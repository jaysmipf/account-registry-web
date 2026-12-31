// Changes made on the website, following the app's TransactionWriter. Each function returns what
// to save, [{ record, fields, before }], or nothing when there's nothing to change. Saving is
// app.js's job. A saved step is { update: changes, create: records, remove: records }; one that
// removes records also has `restoredNames`, the record names Undo adds them back with.

import { field } from "./write.js";
import { draftOf, parseCents, parseDay, usesCheckNumber } from "./draft.js";

/// Marks a transaction cleared or not. A posted amount is a real amount, so clearing also marks
/// it verified, on both sides of a transfer (TransactionWriter.toggleCleared).
export function setCleared(transaction, cleared) {
  const changes = new Changes();
  changes.set(transaction, "isCleared", transaction.isCleared, cleared);
  if (cleared) verify(changes, transaction, true);
  return changes.list;
}

/// Marks a transaction's amount verified or needing review, on both sides of a transfer
/// (TransactionWriter.toggleVerified).
export function setVerified(transaction, verified) {
  const changes = new Changes();
  verify(changes, transaction, verified);
  return changes.list;
}

function verify(changes, transaction, verified) {
  for (const side of [transaction, transaction.peer]) {
    if (side) changes.set(side, "needsReview", side.needsReview, !verified);
  }
}

/// The fields an edited draft changes, [] when there are none (TransactionWriter.apply). Only
/// what was changed in the form is saved, so everything else about the transaction stays as it is.
export function draftChanges(transaction, draft, account) {
  const was = draftOf(transaction);
  const differs = (...keys) => keys.some((key) => draft[key] !== was[key]);
  const fields = {};
  if (differs("accountID")) fields.account = field.string(draft.accountID);
  if (differs("date")) fields.date = field.date(parseDay(draft.date));
  if (differs("type")) fields.typeRaw = field.string(draft.type);
  const cents = parseCents(draft.amount);
  if (differs("amount", "direction") && cents != null) fields.amountCents = field.int(draft.direction === "out" ? -cents : cents);
  if (differs("payee")) fields.payee = field.string(draft.payee.trim());
  // Null empties the field: no category.
  if (differs("categoryID")) fields.category = draft.categoryID ? field.string(draft.categoryID) : null;
  if (usesCheckNumber(draft, account)) {
    if (differs("checkNumber")) fields.checkNumber = field.string(draft.checkNumber.trim());
  } else if (differs("accountID", "type")) {
    fields.checkNumber = field.string("");
  }
  if (differs("notes")) fields.notes = field.string(draft.notes);
  if (differs("isCleared", "isVerified")) {
    fields.isCleared = field.bool(draft.isCleared);
    fields.needsReview = field.bool(!draft.isVerified && !draft.isCleared);
  }
  const { record } = transaction;
  const before = {};
  for (const key of Object.keys(fields)) {
    if (isSame(record.fields[`CD_${key}`], fields[key])) delete fields[key];
    else before[key] = record.fields[`CD_${key}`] ?? null;
  }
  return Object.keys(fields).length ? [{ record, fields, before }] : [];
}

/// Whether two field values match. A missing field, an empty one, and "no" or zero are the same.
const isSame = (a, b) => (a?.value || null) === (b?.value || null);

/// Whether a record already has these values.
export const holds = (record, fields) =>
  Object.entries(fields).every(([key, value]) => isSame(record.fields[`CD_${key}`], value));

/// Yes-or-no fields to change, grouped by record, leaving out ones that already match.
class Changes {
  list = [];
  set(transaction, key, from, to) {
    if (from === to) return;
    let change = this.list.find((c) => c.record === transaction.record);
    if (!change) this.list.push(change = { record: transaction.record, fields: {}, before: {} });
    change.fields[key] = field.bool(to);
    change.before[key] = field.bool(from);
  }
}

/// Points an earlier step at a record's new name, after Undo added it back under that name.
export function renameInStep({ update = [], create = [] }, from, to) {
  for (const change of update) if (change.record.recordName === from) change.record = { ...change.record, recordName: to };
  for (const record of create) if (record.recordName === from) record.recordName = to;
}

/// The step that puts a saved step back, given the records as they are now: changed fields get
/// their old values, added records are deleted, and deleted ones are added back. Null when one of
/// them is gone or has been changed again since, so Undo never replaces someone else's later change.
export function undoing({ update = [], create = [], remove = [], restoredNames = [] }, recordNamed) {
  const result = { update: [], remove: [], create: [] };
  for (const { record, fields, before } of update) {
    const now = recordNamed(record.recordName);
    if (!now || !holds(now, fields)) return null;
    result.update.push({ record: now, fields: before, before: fields });
  }
  for (const record of create) {
    const now = recordNamed(record.recordName);
    if (!now) return null;
    for (const [key, set] of Object.entries(record.fields)) {
      if (!isSame(now.fields[key], set)) return null;
    }
    result.remove.push(now);
  }
  remove.forEach(({ recordType, fields }, i) => {
    // A new name, chosen when it was deleted: a retry can't add it twice, and it can't be mixed up
    // with the deleted record. Core Data's note about moving the old record doesn't apply to it.
    const { CD_moveReceipt, ...kept } = fields;
    result.create.push({ recordType, recordName: restoredNames[i], fields: kept });
  });
  // Its account may have been deleted since.
  if (result.create.some((r) => !recordNamed(r.fields.CD_account?.value))) return null;
  return result;
}
