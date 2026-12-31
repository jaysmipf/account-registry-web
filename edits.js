// Changes made on the website, following the app's TransactionWriter. Each function returns what
// to save, [{ record, fields, before }], or nothing when there's nothing to change. Saving is
// app.js's job. A saved step is { update: changes, create: records, remove: records }.

import { field } from "./write.js";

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

/// The step that puts a saved step back, given the records as they are now: changed fields get
/// their old values, and added records are deleted. Null when one of them is gone or has been
/// changed again since, so Undo never replaces someone else's later change.
export function undoing({ update = [], create = [] }, recordNamed) {
  const result = { update: [], remove: [] };
  for (const { record, fields, before } of update) {
    const now = recordNamed(record.recordName);
    if (!now) return null;
    for (const [key, set] of Object.entries(fields)) {
      if (Number(now.fields[`CD_${key}`]?.value ?? 0) !== set.value) return null;
    }
    result.update.push({ record: now, fields: before, before: fields });
  }
  for (const record of create) {
    const now = recordNamed(record.recordName);
    if (!now) return null;
    for (const [key, set] of Object.entries(record.fields)) {
      if ((now.fields[key]?.value ?? "") !== set.value) return null;
    }
    result.remove.push(now);
  }
  return result;
}
