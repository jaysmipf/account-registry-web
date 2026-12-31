// Saving changes to iCloud in the format the app's Core Data sync uses, so the app picks them up
// like changes from another device. Each record has "CD_entityName", its attributes as "CD_"
// fields, and links to other records by their record names. Empty values are left out when a
// record is created, like the app does.

export const newRecordName = () => crypto.randomUUID().toUpperCase();

/// Field values with their iCloud types; the types must match the app's schema.
export const field = {
  string: (value) => ({ value, type: "STRING" }),
  int: (value) => ({ value, type: "INT64" }),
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

/// Saves everything together or not at all. Returns the saved records with their new change tags.
export async function commit(database, zoneID, { create = [], update = [], remove = [] }) {
  const batch = database.newRecordsBatch({ atomic: true, zoneID });
  if (create.length) batch.create(create);
  if (update.length) batch.update(update);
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
    // iCloud calls adding a record that's already there a conflict.
    const onlyAdds = !update.length && !remove.length;
    throw new SaveError(onlyAdds && codeOf(cause) === "CONFLICT" ? "EXISTS" : codeOf(cause), cause?.reason);
  }
  // Deleted records are marked, whatever iCloud sends back for them.
  const removed = new Set(remove.map((r) => r.recordName));
  const saved = (response.records ?? []).filter((r) => !removed.has(r.recordName));
  return [...saved, ...[...removed].map((recordName) => ({ recordName, deleted: true }))];
}
