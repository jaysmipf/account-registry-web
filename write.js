// Saving changes to iCloud in the format the app's Core Data sync uses, so the app picks them up
// like changes from another device. Each record has "CD_entityName", its attributes as "CD_"
// fields, and links to other records by their record names. Empty values are left out when a
// record is created, like the app does.

export const newRecordName = () => crypto.randomUUID().toUpperCase();

/// Field values with their iCloud types; the types must match the app's schema.
export const field = {
  string: (value) => ({ value, type: "STRING" }),
  int: (value) => ({ value, type: "INT64" }),
  /// iCloud reports a number with decimals as this type; pass the type of one already saved, if any.
  double: (value, type = "DOUBLE") => ({ value, type }),
  bool: (value) => ({ value: value ? 1 : 0, type: "INT64" }),
  date: (value) => ({ value: value.getTime(), type: "TIMESTAMP" }),
};

/// A new record for `commit`. `recordName` is chosen by the caller and reused when trying again
/// after a dropped connection, so the same thing can't be added twice.
export function newRecord(entity, recordName, fields) {
  const wrapped = { CD_entityName: field.string(entity), CD_id: field.string(newRecordName()) };
  for (const [key, value] of Object.entries(fields)) if (value != null) wrapped[`CD_${key}`] = value;
  return { recordType: `CD_${entity}`, recordName, fields: wrapped };
}

/// A change to a record already read from iCloud: only the given fields. Its change tag makes
/// iCloud refuse the change if another device got there first.
export function changedRecord(record, fields) {
  const wrapped = {};
  for (const [key, value] of Object.entries(fields)) wrapped[`CD_${key}`] = value;
  return { recordType: record.recordType, recordName: record.recordName, recordChangeTag: record.recordChangeTag, fields: wrapped };
}

/// A change that empties some fields (given as null). iCloud's update can only set fields, so this
/// sends the whole record without them, for iCloud to put in place of the old one. It carries the
/// change tag too, so it's refused if another device got there first.
export function replacedRecord(record, fields) {
  const wrapped = { ...record.fields };
  for (const [key, value] of Object.entries(fields)) {
    if (value == null) delete wrapped[`CD_${key}`]; else wrapped[`CD_${key}`] = value;
  }
  return { recordType: record.recordType, recordName: record.recordName, recordChangeTag: record.recordChangeTag, fields: wrapped };
}

export class SaveError extends Error {
  constructor(code, reason) {
    super(reason || code);
    this.code = code;
  }
  /// Another device changed or deleted the record since it was read.
  get isConflict() { return this.code === "CONFLICT" || this.code === "NOT_FOUND"; }
  get alreadyExists() { return this.code === "EXISTS"; }
}

const codeOf = (error) => error?.serverErrorCode || error?.ckErrorCode || "UNKNOWN";

/// iCloud turned a save away because it was busy, often with a change from the app arriving at the
/// same moment ("Sync zone CAS Op-Lock failed"). Nothing was saved, so it's fine to send again.
const isBusy = (code, reason) => ["TRY_AGAIN_LATER", "THROTTLED"].includes(code) || /op-lock|concurrent write|retry request/i.test(reason ?? "");
const busyWaits = [1000, 2000, 4000];

/// What went wrong and what to do about it, without iCloud's technical wording.
export function plainReason(error) {
  const code = error?.code ?? codeOf(error);
  if (isBusy(code, error?.message ?? error?.reason)) return "iCloud is still busy with another change, such as one you just made in the app. Wait a few seconds, then try again.";
  if (code.startsWith?.("AUTHENTICATION")) return "Your iCloud sign-in has ended. Reload this page and sign in again.";
  if (code === "QUOTA_EXCEEDED") return "Your iCloud storage is full.";
  if (code === "ACCESS_DENIED") return "This Apple Account isn’t allowed to change this household.";
  return "iCloud didn’t answer as expected. Check your connection, then try again.";
}

/// Saves everything together or not at all, waiting and sending it again when iCloud is busy.
/// Returns the saved records with their new change tags; `isWhole` marks the replaced ones, whose
/// missing fields are empty rather than unchanged.
export async function commit(database, zoneID, step) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await commitOnce(database, zoneID, step);
    } catch (error) {
      if (!isBusy(error.code, error.message) || attempt === busyWaits.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, busyWaits[attempt]));
    }
  }
}

async function commitOnce(database, zoneID, { create = [], update = [], replace = [], remove = [] }) {
  // Without a zone it's the default one, for a single record; iCloud has no all-or-nothing saves there.
  const batch = database.newRecordsBatch(zoneID ? { atomic: true, zoneID } : { atomic: false });
  if (create.length) batch.create(create);
  if (update.length) batch.update(update);
  if (replace.length) batch.replace(replace);
  if (remove.length) {
    batch.delete(remove.map(({ recordName, recordType, recordChangeTag }) => ({ recordName, recordType, recordChangeTag })));
  }
  let response;
  try {
    response = await batch.commit();
  } catch (error) {
    throw new SaveError(codeOf(error), error?.reason);
  }
  if (response.hasErrors) {
    // In a batch that failed together, the other records only say so; report the actual cause.
    const cause = response.errors.find((e) => codeOf(e) !== "ATOMIC_ERROR" && codeOf(e) !== "ATOMIC_FAILURE") ?? response.errors[0];
    if (isBusy(codeOf(cause), cause?.reason)) throw new SaveError("TRY_AGAIN_LATER", cause?.reason);
    // iCloud calls adding a record that's already there a conflict.
    const onlyAdds = !update.length && !replace.length && !remove.length;
    throw new SaveError(onlyAdds && codeOf(cause) === "CONFLICT" ? "EXISTS" : codeOf(cause), cause?.reason);
  }
  // Deleted records are marked, whatever iCloud sends back for them.
  const removed = new Set(remove.map((r) => r.recordName));
  const replaced = new Map(replace.map((r) => [r.recordName, r]));
  const saved = (response.records ?? []).filter((r) => !removed.has(r.recordName)).map((r) =>
    (replaced.has(r.recordName) ? { ...r, fields: { ...replaced.get(r.recordName).fields, ...r.fields }, isWhole: true } : r));
  return [...saved, ...[...removed].map((recordName) => ({ recordName, deleted: true }))];
}
