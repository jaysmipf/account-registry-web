// What goes into a transaction's form, following the app's TransactionDraft, TransactionType,
// PayeeIndex, CategoryPicker, and TransactionWriter. The form that uses these is editor.js.

import { compareNames } from "./records.js";
import { today, dayKey, noon } from "./dates.js";
import { field, newRecordName } from "./write.js";
import { plainMoney as money } from "./ui.js";

/// Which way money moves for each type; EFT can go either way (TransactionType.requiredDirection).
const requiredDirection = { atm: "out", check: "out", debit: "out", withdrawal: "out", credit: "in", deposit: "in" };
const opposite = { debit: "credit", credit: "debit", deposit: "withdrawal", atm: "deposit", check: "deposit", withdrawal: "deposit" };

/// The type if it fits the direction, otherwise its opposite (TransactionType.matching).
export const matchingType = (type, direction) =>
  (requiredDirection[type] && requiredDirection[type] !== direction ? opposite[type] : type);

/// The direction after choosing a type: the type's own, or the one already chosen.
export const directionFor = (type, direction) => requiredDirection[type] ?? direction;

export const newDraft = (accountID) => ({
  accountID, type: "debit", direction: "out", amount: "", date: dayKey(today()), payee: "",
  categoryID: null, checkNumber: "", notes: "", isCleared: false, isVerified: true,
  /// The other account when the type is "transfer".
  transferAccountID: null,
  /// Parts in different categories, [{ id, categoryID, amount, notes }]; empty when it isn't split.
  splits: [],
});

export const newPart = (categoryID = null, amount = "") => ({ id: newRecordName(), categoryID, amount, notes: "" });

/// A transaction as the form shows it (TransactionDraft(editing:)). An old type and direction that
/// disagree are left alone until one of them is changed.
export const draftOf = (t) => ({
  accountID: t.account.id, type: t.peer ? "transfer" : t.type, amount: money(Math.abs(t.amountCents)),
  direction: t.amountCents === 0 ? directionFor(t.type, "out") : t.amountCents < 0 ? "out" : "in",
  date: dayKey(t.date), payee: t.payee, categoryID: t.category?.id ?? null, checkNumber: t.checkNumber,
  notes: t.notes, isCleared: t.isCleared, isVerified: !t.needsReview,
  transferAccountID: t.peer?.account.id ?? null,
  splits: t.splits.map((s) => ({ id: s.id, categoryID: s.category?.id ?? null, amount: money(Math.abs(s.amountCents)), notes: s.notes })),
});

export const isSameDraft = (a, b) => Object.keys(a).every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));

/// Cents the parts don't cover yet; negative when they're more than the amount.
export const unassignedCents = (draft) =>
  (parseCents(draft.amount) ?? 0) - draft.splits.reduce((sum, part) => sum + (parseCents(part.amount) ?? 0), 0);

/// "1,234.5" or "$1234.50" as whole cents; null for anything that isn't an amount above zero.
export function parseCents(text) {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) return null;
  const cents = Number((match[1] || "0").replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 && cents < 1e12 ? cents : null;
}

/// "2026-12-31" from a date field, as noon that day; null when it's empty or incomplete.
export function parseDay(text) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  return match && Number(match[1]) >= 1900 ? noon(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

/// What still has to be filled in, by field; empty when the draft can be saved. When editing, an
/// amount of zero or a missing name that was already there (`original`) is allowed to stay.
export function problems(draft, original) {
  const result = {};
  if (!draft.accountID) result.account = "Choose an account.";
  if (parseCents(draft.amount) == null && draft.amount !== original?.amount) result.amount = "Enter an amount above zero, like 12.34. Use Money Out or Money In instead of a minus sign.";
  if (!parseDay(draft.date)) result.date = "Choose a date.";
  if (draft.type === "transfer") {
    if (!draft.transferAccountID) result.transferAccountID = "Choose the other account.";
    return result;
  }
  if (!draft.payee.trim() && draft.payee !== original?.payee) result.payee = "Enter who the money went to or came from.";
  if (draft.splits.length) {
    if (draft.splits.some((part) => !part.categoryID)) result.splits = "Choose a category for each part.";
    else if (draft.splits.some((part) => parseCents(part.amount) == null)) result.splits = "Enter an amount above zero for each part.";
    else if (unassignedCents(draft) !== 0) result.splits = "The parts need to add up to the amount.";
  }
  return result;
}

export const usesCheckNumber = (draft, account) => account?.kind === "checking" || draft.type === "check";

/// How each payee was last used (PayeeIndex): its category, type, and direction.
export function payeeIndex(model) {
  const entries = new Map();
  const oldestFirst = [...model.transactions].sort((a, b) => a.date - b.date || a.createdAt - b.createdAt);
  for (const t of oldestFirst) {
    if (!t.payee || t.payee.startsWith("To::") || t.payee.startsWith("From::")) continue;
    const key = t.payee.toLowerCase();
    entries.set(key, { name: t.payee, last: t, useCount: (entries.get(key)?.useCount ?? 0) + 1 });
  }
  return [...entries.values()];
}

export function payeeSuggestions(index, text, limit = 5) {
  const query = text.trim().toLowerCase();
  if (!query) return [];
  const starts = (entry) => entry.name.toLowerCase().startsWith(query);
  return index
    .filter((entry) => entry.name.toLowerCase().includes(query) && entry.name.toLowerCase() !== query)
    .sort((a, b) => starts(b) - starts(a) || b.useCount - a.useCount)
    .slice(0, limit);
}

/// Fills in the category, type, and direction from a payee's last use. The account is left alone.
/// The amount's sign decides when an old type and direction disagree. When editing, only the
/// category is filled in, like the app.
export function applyPayee(draft, { name, last }, isEditing = false) {
  draft.payee = name;
  if (last.category) draft.categoryID = last.category.id;
  if (isEditing || last.type === "transfer") return;
  draft.direction = last.amountCents === 0 ? directionFor(last.type, "out") : last.amountCents < 0 ? "out" : "in";
  draft.type = matchingType(last.type, draft.direction);
}

export const visibleCategories = (model, selectedID) => model.categories
  .filter((c) => !c.isHidden || c.id === selectedID)
  .sort((a, b) => compareNames(a.fullName, b.fullName));

/// Categories containing every typed word ("food din" finds Food::Dining Out), those starting
/// with the text first, then A to Z.
export function categorySuggestions(categories, text, limit = 8) {
  const query = text.trim().toLowerCase();
  const words = query.split(/[\s:]+/).filter(Boolean);
  if (!words.length) return [];
  const starts = (c) => c.fullName.toLowerCase().startsWith(query) || c.name.toLowerCase().startsWith(query);
  return categories
    .filter((c) => words.every((word) => c.fullName.toLowerCase().includes(word)))
    .sort((a, b) => starts(b) - starts(a) || compareNames(a.fullName, b.fullName))
    .slice(0, limit);
}

/// The fields of a new transaction, the same ones the app fills in (TransactionWriter). Transfers
/// get the rest in edits.js.
export function transactionFields(draft, account) {
  const cents = parseCents(draft.amount);
  return {
    account: field.string(draft.accountID),
    category: draft.categoryID && !draft.splits.length ? field.string(draft.categoryID) : null,
    date: field.date(parseDay(draft.date)),
    createdAt: field.date(new Date()),
    typeRaw: field.string(draft.type),
    amountCents: field.int(draft.direction === "out" ? -cents : cents),
    payee: field.string(draft.payee.trim()),
    notes: field.string(draft.notes),
    checkNumber: field.string(usesCheckNumber(draft, account) ? draft.checkNumber.trim() : ""),
    isCleared: field.bool(draft.isCleared),
    needsReview: field.bool(!draft.isVerified && !draft.isCleared),
  };
}
