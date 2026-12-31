// What each change saves, following the app's TransactionWriter. Saving itself is app.js's and
// session.js's job. A step is { update: [{ record, fields, before }], create: records,
// remove: records }, saved together or not at all. One that removes records also has
// `restoredNames`, the record names Undo adds them back with.

import { field, newRecord, newRecordName } from "./write.js";
import { dayKey } from "./dates.js";
import { draftOf, isSameDraft, parseCents, parseDay, usesCheckNumber, transactionFields } from "./draft.js";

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

// MARK: Transactions with everything that belongs to them

/// The records of a transaction, the other side of its transfer, and its split parts, by name.
export const groupOf = (transaction) => new Map(
  [transaction, transaction.peer, ...transaction.splits].filter(Boolean).map(({ record }) => [record.recordName, record]));

/// Every record that points at a transaction: its split parts, and the other side of a transfer.
/// The app replaces a split's parts without changing the transaction's own record, so parts that
/// weren't there before are the only sign that somebody edited them.
export const pointingAt = (records, name) => records.filter(({ fields }) =>
  fields.CD_transaction?.value === name || fields.CD_transferPeer?.value === name);

/// The record names of a transaction's split parts, or a category's amounts for single months, in
/// a fixed order for comparing.
export const partNames = (records, name) => records.filter((r) => r.fields.CD_transaction?.value === name
  || (r.recordType === "CD_BudgetAmount" && r.fields.CD_category?.value === name)).map((r) => r.recordName).sort();

/// The records that use an account, category, or recurring item: transactions, split parts,
/// recurring items, goals, and balance updates. A category's own monthly amounts don't count.
export const usersOf = (records, name) => records.filter(({ recordType, fields }) => recordType !== "CD_BudgetAmount"
  && [fields.CD_account, fields.CD_transferAccount, fields.CD_category, fields.CD_recurringItem].some((link) => link?.value === name));

/// Whether something uses the account, category, or recurring item a step added by now, so Undo
/// can't remove it.
export const isInUse = (step, records) => Boolean(step.isWholeItem) && (step.create ?? []).some((made) =>
  ["CD_Account", "CD_BudgetCategory", "CD_RecurringItem"].includes(made.recordType) && usersOf(records, made.recordName).length > 0);

/// The records a finished draft should end up as (TransactionWriter.apply), and any categories
/// that have to be added for them. `names` holds the record names for new records and `made` what
/// was first made with them, both kept while the form is open so trying again can't add anything
/// twice. Fields that weren't changed keep the values they have.
export function planned({ transaction, names, made }, draft, model) {
  if (transaction && isSameDraft(draft, draftOf(transaction))) return { records: groupOf(transaction), categories: [] };
  const accountNamed = (id) => model.accounts.find((a) => a.id === id);
  const account = accountNamed(draft.accountID);
  const records = new Map();
  const categories = [];

  const make = (entity, name, fields) => {
    const record = newRecord(entity, name, fields);
    if (!made.has(name)) made.set(name, record);
    for (const key of ["CD_id", "CD_createdAt"]) if (record.fields[key]) record.fields[key] = made.get(name).fields[key];
    return record;
  };
  const changed = (record, fields) => {
    const result = { ...record, fields: { ...record.fields } };
    for (const [key, value] of Object.entries(fields)) {
      if (value == null) delete result.fields[`CD_${key}`]; else result.fields[`CD_${key}`] = value;
    }
    records.set(result.recordName, result);
    return result;
  };
  /// The category a transfer goes in, added when the household doesn't have it yet.
  const category = (fullName, kind) => {
    const existing = model.categories.find((c) => c.fullName === fullName);
    if (existing) return field.string(existing.id);
    const name = names.categories[fullName] ??= newRecordName();
    if (!categories.some((c) => c.recordName === name)) {
      const [group, ...rest] = fullName.split("::");
      categories.push(make("BudgetCategory", name, {
        ledger: field.string(model.id), group: field.string(group), name: field.string(rest.join("::")), kindRaw: field.string(kind),
        monthlyBudgetCents: field.int(0), isHidden: field.bool(false), excludeFromBudget: field.bool(true),
      }));
    }
    return field.string(name);
  };

  let main = transaction
    ? changed(transaction.record, changedFields(transaction, draft, account))
    : changed(make("LedgerTransaction", names.main, transactionFields(draft, account)), {});
  const peer = transaction?.peer;

  if (draft.type === "transfer") {
    // Card payments are Debit in Bills::Credit Card from the bank and Credit in Payments on the
    // card; other transfers are "To::" and "From::" in Transfer (TransactionWriter.applyTransfer).
    const other = accountNamed(draft.transferAccountID);
    const isOut = draft.direction === "out";
    const [from, to] = isOut ? [account, other] : [other, account];
    const label = (a) => a.name.replaceAll("::", " ");
    const side = (type, payee, categoryField) => ({ typeRaw: field.string(type), payee: field.string(payee), category: categoryField });
    const [outSide, inSide] = from.accountClass === "asset" && to.kind === "credit"
      ? [side("debit", to.name, category("Bills::Credit Card", "expense")), side("credit", to.name, category("Payments", "other"))]
      : [side("transfer", `To::${label(to)}`, category("Transfer", "other")), side("transfer", `From::${label(from)}`, category("Transfer", "other"))];
    main = changed(main, { ...(isOut ? outSide : inSide), ...(peer ? {} : { transferPeer: field.string(names.peer) }) });
    const shared = {
      ...(isOut ? inSide : outSide), account: field.string(other.id), date: main.fields.CD_date,
      amountCents: field.int(-Number(main.fields.CD_amountCents?.value ?? 0)), notes: main.fields.CD_notes ?? field.string(""),
      needsReview: main.fields.CD_needsReview ?? field.bool(false), whoRaw: main.fields.CD_whoRaw ?? null,
    };
    if (peer) changed(peer.record, shared);
    else {
      changed(make("LedgerTransaction", names.peer, {
        ...shared, createdAt: field.date(new Date()), checkNumber: field.string(""), isCleared: field.bool(false), transferPeer: field.string(names.main),
      }), {});
    }
    return { records, categories };
  }

  // Changing a transfer into an ordinary transaction keeps the other side but unlinks it.
  if (peer) {
    changed(main, { transferPeer: null });
    changed(peer.record, { transferPeer: null });
  }
  draft.splits.forEach((part, order) => {
    const cents = parseCents(part.amount) ?? 0;
    const fields = {
      transaction: field.string(names.main), category: field.string(part.categoryID), order: field.int(order),
      amountCents: field.int(draft.direction === "out" ? -cents : cents), notes: field.string(part.notes.trim()),
    };
    const existing = transaction?.splits.find((s) => s.id === part.id)?.record;
    changed(existing ?? make("TransactionSplit", part.id, fields), fields);
  });
  return { records, categories };
}

/// The transaction's own fields that an edited draft changes.
function changedFields(transaction, draft, account) {
  const was = draftOf(transaction);
  const differs = (...keys) => keys.some((key) => draft[key] !== was[key]);
  const fields = {};
  if (differs("accountID")) fields.account = field.string(draft.accountID);
  if (draft.date !== dayKey(transaction.date)) fields.date = field.date(parseDay(draft.date));
  if (differs("type")) fields.typeRaw = field.string(draft.type);
  const cents = parseCents(draft.amount);
  if (differs("amount", "direction") && cents != null) fields.amountCents = field.int(draft.direction === "out" ? -cents : cents);
  if (differs("payee")) fields.payee = field.string(draft.payee.trim());
  // A split transaction's parts carry the categories; it has none of its own. Null empties it.
  if (draft.splits.length) fields.category = null;
  else if (differs("categoryID") || was.splits.length) fields.category = draft.categoryID ? field.string(draft.categoryID) : null;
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
  return fields;
}

/// What's left after deleting one side of a transfer: the other side, no longer linked.
export function otherSideAlone(group, mainName, peerName) {
  const peer = group.get(peerName);
  if (!peer) return new Map();
  const { CD_transferPeer, ...fields } = peer.fields;
  return new Map([[peerName, { ...peer, fields }]]);
}

// MARK: Steps

/// Whether two field values match. A missing field, an empty one, and "no" or zero are the same.
const isSame = (a, b) => (a?.value || null) === (b?.value || null);

/// Core Data's own note about moving a record; not part of what the record says.
const isContent = (key) => key.startsWith("CD_") && !key.startsWith("CD_moveReceipt");
const contentKeys = (...records) => [...new Set(records.flatMap((r) => Object.keys(r.fields).filter(isContent)))];

/// The step that turns some records into others, both by name.
export function stepBetween(from, to) {
  const step = { update: [], create: [], remove: [], restoredNames: [] };
  for (const [name, record] of to) {
    const old = from.get(name);
    if (!old) {
      step.create.push({ recordType: record.recordType, recordName: name, fields: record.fields });
      continue;
    }
    const keys = contentKeys(old, record).filter((key) => !isSame(old.fields[key], record.fields[key]));
    if (!keys.length) continue;
    const pick = (source) => Object.fromEntries(keys.map((key) => [key.slice(3), source.fields[key] ?? null]));
    step.update.push({ record: old, fields: pick(record), before: pick(old) });
  }
  for (const [name, record] of from) {
    if (to.has(name)) continue;
    step.remove.push(record);
    step.restoredNames.push(newRecordName());
  }
  return step;
}

export const isEmpty = ({ update, create, remove }) => !update.length && !create.length && !remove.length;

/// Whether two sets of records say the same thing.
export const matches = (a, b) => a.size === b.size && [...a].every(([name, record]) => {
  const other = b.get(name);
  return other && contentKeys(record, other).every((key) => isSame(record.fields[key], other.fields[key]));
});

/// Whether a record already has these values.
const holds = (record, fields) =>
  Object.entries(fields).every(([key, value]) => isSame(record.fields[`CD_${key}`], value));

/// Whether a step that was sent did get saved, given the records as they are now.
export const wentThrough = ({ update = [], create = [], remove = [] }, recordNamed) =>
  update.every(({ record, fields }) => { const now = recordNamed(record.recordName); return now && holds(now, fields); })
  && create.every((r) => recordNamed(r.recordName)) && remove.every((r) => !recordNamed(r.recordName));

/// The same step with records under new names, wherever it mentions them. `names` maps old to new.
export function renamed({ update = [], create = [], remove = [], ...rest }, names) {
  const name = (old) => names.get(old) ?? old;
  const fields = (source) => Object.fromEntries(Object.entries(source).map(([key, value]) =>
    [key, value && names.has(value.value) ? { ...value, value: name(value.value) } : value]));
  const record = (r) => ({ ...r, recordName: name(r.recordName), fields: fields(r.fields) });
  return {
    ...rest, create: create.map(record), remove: remove.map(record),
    update: update.map((c) => ({ record: record(c.record), fields: fields(c.fields), before: fields(c.before) })),
  };
}

/// The new names a step's deleted records get when Undo adds them back. A deleted record's own
/// name isn't used again, so the two can't be mixed up.
export const restoredNames = ({ remove = [], restoredNames: names = [] }) =>
  new Map(remove.map((record, i) => [record.recordName, names[i]]));

const links = ["account", "transferAccount", "category", "recurringItem", "transferPeer", "transaction"];

/// The step that puts a saved step back, given the records as they are now: changed fields get
/// their old values, added records are deleted, and deleted ones are added back. Null when one of
/// them is gone or has been changed again since, so Undo never replaces someone else's later change.
export function undoing(step, recordNamed) {
  const result = { update: [], remove: [], create: [] };
  for (const { record, fields, before } of step.update ?? []) {
    const now = recordNamed(record.recordName);
    if (!now || !holds(now, fields)) return null;
    result.update.push({ record: now, fields: before, before: fields });
  }
  for (const record of step.create ?? []) {
    const now = recordNamed(record.recordName);
    if (!now || !Object.entries(record.fields).every(([key, set]) => isSame(now.fields[key], set))) return null;
    // Other transactions may use a category that was added for a transfer, so it stays. One added
    // on its own (`isWholeItem`) goes.
    if (record.recordType !== "CD_BudgetCategory" || step.isWholeItem) result.remove.push(now);
  }
  for (const { recordType, recordName, fields } of step.remove ?? []) {
    result.create.push({ recordType, recordName, fields: Object.fromEntries(Object.entries(fields).filter(([key]) => isContent(key))) });
  }
  // Links to deleted records follow them to their new names.
  const names = restoredNames(step);
  const { update, create, remove } = renamed(result, names);
  // What the records belong to may have been deleted since.
  const added = new Set(create.map((r) => r.recordName));
  const isThere = (link) => !link?.value || added.has(link.value) || recordNamed(link.value);
  if (!update.every(({ fields }) => links.every((key) => isThere(fields[key])))) return null;
  // A category, recurring item, or the account a goal is kept in can be missing; the rest can't.
  for (const r of create) {
    const optional = ["CD_recurringItem", r.recordType !== "CD_BudgetAmount" && "CD_category", r.recordType === "CD_SavingsGoal" && "CD_account"];
    for (const key of optional) if (key && !isThere(r.fields[key])) delete r.fields[key];
  }
  if (!create.every((r) => isThere(r.fields.CD_account) && isThere(r.fields.CD_transferAccount) && isThere(r.fields.CD_transaction) && isThere(r.fields.CD_transferPeer)
    && (r.recordType !== "CD_BudgetAmount" || isThere(r.fields.CD_category)))) return null;
  return { update, create, remove };
}
