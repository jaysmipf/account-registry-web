// Adding and changing accounts, categories with their budgets, and balance updates, following the
// app's AccountDraft, CategoryEditorView, and BalanceUpdateView. The forms are in itemforms.js;
// app.js does the saving.

import { kinds } from "./records.js";
import { field, newRecord, newRecordName } from "./write.js";
import { addMonths, dayKey, monthKey, startOfMonth, today } from "./dates.js";
import { parseCents, parseDay } from "./draft.js";
import { plainMoney } from "./ui.js";
import { categoryHistory } from "./calc.js";
import { SaveSession } from "./session.js";
import { usersOf, stepBetween, matches, partNames } from "./edits.js";

// MARK: Typing amounts

/// "1,234.5", "-$20", "($20)", or "0" as whole cents; null for anything that isn't an amount.
export function parseSigned(text) {
  const match = /^(?:([-−])\s*|(\())?(\$?)\s*([-−]?)([\d,.]+)\)?$/.exec(text.trim());
  if (!match) return null;
  const isNegative = Boolean(match[1] || match[2] || match[4]);
  if (/^0*(?:\.0{0,2})?$/.test(match[5]) && match[5].includes("0")) return 0;
  const cents = parseCents(match[5]);
  return cents == null ? null : isNegative ? -cents : cents;
}

/// An amount that can be zero but not negative. A blank field is zero.
export function parsePlain(text) {
  if (!text.trim()) return 0;
  const cents = parseSigned(text);
  return cents != null && cents >= 0 ? cents : null;
}

/// "22.99" or "22.99%" as 0.2299; blank is zero, and null isn't a rate.
export function parseRate(text) {
  if (!text.trim()) return 0;
  const match = /^(\d{1,3}(?:\.\d*)?|\.\d+)\s*%?$/.exec(text.trim());
  return match && Number(match[1]) <= 100 ? Number((Number(match[1]) / 100).toFixed(6)) : null;
}

export const showRate = (rate) => `${(rate * 100).toFixed(2)}%`;

// MARK: Accounts

export const ownerships = { personal: "Personal", joint: "Joint" };
export const accountClasses = { asset: "Asset", liability: "Liability" };
export const isManualByDefault = (kind) => ["investments", "loans"].includes(kinds[kind].group);

export const accountDraft = (account) => (account ? {
  name: account.name, institution: account.institution, number: account.number,
  kind: account.kind, accountClass: account.accountClass, ownership: account.ownership ?? "personal",
  isManual: account.isManual, isClosed: account.isClosed, isHiddenFromDashboard: account.isHiddenFromDashboard,
  creditLimit: plainMoney(account.creditLimitCents), apr: showRate(account.apr), paymentMethod: account.paymentMethod,
  fixedPayment: plainMoney(account.fixedPaymentCents), escrow: plainMoney(account.monthlyEscrowCents),
} : {
  name: "", institution: "", number: "", kind: "checking", accountClass: "asset", ownership: "personal",
  isManual: false, isClosed: false, isHiddenFromDashboard: false,
  creditLimit: "", apr: "", paymentMethod: "payInFull", fixedPayment: "", escrow: "",
});

/// Which of the Liability Details a draft shows.
export const accountDetails = ({ accountClass, kind }) => {
  const isLiability = accountClass === "liability";
  return { apr: isLiability, paymentMethod: isLiability, fixedPayment: isLiability, creditLimit: isLiability && kind === "credit", escrow: isLiability && kind !== "credit" };
};

export function accountProblems(draft) {
  const result = {};
  const shows = accountDetails(draft);
  if (!draft.name.trim()) result.name = "Enter a name for the account.";
  for (const key of ["creditLimit", "fixedPayment", "escrow"]) {
    if (shows[key] && parsePlain(draft[key]) == null) result[key] = "Enter an amount, like 1,500.00, or leave it blank.";
  }
  if (shows.apr && parseRate(draft.apr) == null) result.apr = "Enter a rate from 0 to 100, like 22.99.";
  return result;
}

/// How each part of the account form is saved. An amount or rate that can't be read, in a field
/// that isn't showing, is left as it was.
const accountFields = {
  name: (d) => ["name", field.string(d.name.trim())],
  institution: (d) => ["institution", field.string(d.institution.trim())],
  number: (d) => ["number", field.string(d.number.trim())],
  kind: (d) => ["kindRaw", field.string(d.kind)],
  accountClass: (d) => ["classRaw", field.string(d.accountClass)],
  ownership: (d) => ["ownershipRaw", field.string(d.ownership)],
  isManual: (d) => ["isManual", field.bool(d.isManual)],
  isClosed: (d) => ["isClosed", field.bool(d.isClosed)],
  isHiddenFromDashboard: (d) => ["isHiddenFromDashboard", field.bool(d.isHiddenFromDashboard)],
  creditLimit: (d) => ["creditLimitCents", whole(parsePlain(d.creditLimit))],
  apr: (d, rateType) => ["apr", parseRate(d.apr) == null ? undefined : field.double(parseRate(d.apr), rateType)],
  paymentMethod: (d) => ["paymentMethodRaw", field.string(d.paymentMethod)],
  fixedPayment: (d) => ["fixedPaymentCents", whole(parsePlain(d.fixedPayment))],
  escrow: (d) => ["monthlyEscrowCents", whole(parsePlain(d.escrow))],
};
const whole = (cents) => (cents == null ? undefined : field.int(cents));

/// The records an account's draft should end up as.
function plannedAccount(session, draft, model) {
  const { item: account, main } = session;
  const was = accountDraft(account);
  const rateType = model.accounts.map((a) => a.record.fields.CD_apr?.type).find(Boolean);
  const fields = {};
  for (const [key, make] of Object.entries(accountFields)) {
    if (account && draft[key] === was[key]) continue;
    const [name, value] = make(draft, rateType);
    // A new account's zero rate is left out, like any other empty value.
    if (value !== undefined && !(!account && key === "apr" && value.value === 0)) fields[name] = value;
  }
  return new Map([[main, account ? withFields(account.record, fields)
    : session.make("Account", main, { ledger: field.string(model.id), createdAt: field.date(new Date()), ...fields })]]);
}

export const withFields = (record, fields) =>
  ({ ...record, fields: { ...record.fields, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [`CD_${key}`, value])) } });

// MARK: Categories and budgets

export const categoryKinds = { expense: "Expense", income: "Income", other: "Other" };

/// This month and the next 11, as yyyymm.
export const upcomingMonths = () => Array.from({ length: 12 }, (_, i) => monthKey(addMonths(startOfMonth(today()), i)));

export const categoryDraft = (category) => ({
  group: category?.group ?? "", name: category?.name ?? "", kind: category?.kind ?? "expense",
  excludeFromBudget: category?.excludeFromBudget ?? false, isHidden: category?.isHidden ?? false,
  budget: category ? plainMoney(category.monthlyBudgetCents) : "",
  /// Amounts for single months; blank uses the usual budget.
  months: Object.fromEntries(upcomingMonths().map((month) =>
    [month, category?.budgetAmounts.has(month) ? plainMoney(category.budgetAmounts.get(month)) : ""])),
});

/// "Food::Groceries", or only the group when there's no subcategory (BudgetCategory.fullName).
export const fullNameOf = ({ group, name }) => {
  const [g, n] = [group.trim(), name.trim()];
  return !n || n === g ? g : `${g}::${n}`;
};

/// Whether the name is taken. One that hasn't changed is fine, so old duplicates can still be edited.
export const isDuplicate = (draft, model, id) => model.categories.find((c) => c.id === id)?.fullName !== fullNameOf(draft)
  && model.categories.some((c) => c.fullName === fullNameOf(draft));

export function categoryProblems(draft, model, id) {
  const result = {};
  if (!draft.group.trim()) result.group = "Enter a group, like Food.";
  else if (isDuplicate(draft, model, id)) result.group = `${fullNameOf(draft)} already exists.`;
  if (parsePlain(draft.budget) == null) result.budget = "Enter an amount, like 250.00, or leave it blank.";
  for (const [month, text] of Object.entries(draft.months)) {
    if (text.trim() && parsePlain(text) == null) result[`month-${month}`] = "Enter an amount, or leave it blank to use the usual budget.";
  }
  return result;
}

function plannedCategory(session, draft, model) {
  const { item: category, main } = session;
  const was = categoryDraft(category);
  const differs = (...keys) => !category || keys.some((key) => draft[key] !== was[key]);
  const values = {
    ...(differs("group") && { group: field.string(draft.group.trim()) }),
    ...(differs("name") && { name: field.string(draft.name.trim()) }),
    ...(differs("kind") && { kindRaw: field.string(draft.kind) }),
    ...(differs("isHidden") && { isHidden: field.bool(draft.isHidden) }),
    ...(differs("excludeFromBudget", "kind") && { excludeFromBudget: field.bool(draft.excludeFromBudget || draft.kind === "other") }),
    ...(differs("budget") && { monthlyBudgetCents: field.int(parsePlain(draft.budget) ?? 0) }),
  };
  const records = new Map([[main, category ? withFields(category.record, values)
    : session.make("BudgetCategory", main, { ledger: field.string(model.id), ...values })]]);
  for (const record of category?.budgetRecords ?? []) records.set(record.recordName, record);
  for (const [month, text] of Object.entries(draft.months)) {
    // Months left alone keep what they have, even if another month was opened by an older form.
    if (text === (was.months[month] ?? "")) continue;
    const [first, ...extra] = (category?.budgetRecords ?? []).filter((r) => Number(r.fields.CD_month?.value) === Number(month));
    // The app expects one amount per month, so any extra goes.
    for (const record of extra) records.delete(record.recordName);
    if (!text.trim()) {
      if (first) records.delete(first.recordName);
      continue;
    }
    const amountCents = field.int(parsePlain(text));
    if (first) records.set(first.recordName, withFields(first, { amountCents }));
    else {
      const name = session.monthNames[month] ??= newRecordName();
      records.set(name, session.make("BudgetAmount", name, { category: field.string(main), month: field.int(Number(month)), amountCents }));
    }
  }
  return records;
}

/// The average per month over the last 12 full months.
export const averageLast12 = (model, category) => categoryHistory(model, category).averageLast12Cents;

/// iCloud saves at most 200 records together, and deleting a category changes everything in it.
export const mostTogether = 200;
const removalSize = (records, category) => usersOf(records, category.id).length + category.budgetRecords.length + 1;

/// What deleting a category would do, for asking first: how many transactions use it, how many
/// recurring items, and whether it's too many to do here.
export function categoryUse(model, category) {
  const users = usersOf(model.source.records, category.id);
  const count = (type) => users.filter((r) => r.recordType === type).length;
  const split = users.filter((r) => r.recordType === "CD_TransactionSplit").map((r) => r.fields.CD_transaction?.value);
  return {
    transactions: count("CD_LedgerTransaction") + new Set(split).size, recurring: count("CD_RecurringItem"),
    isTooMany: removalSize(model.source.records, category) > mostTogether,
  };
}

// MARK: Balance updates

export const updateDraft = (model, account) => ({ balance: plainMoney(model.balance(account).expected), date: dayKey(today()) });

export function updateProblems(draft) {
  const result = {};
  if (parseSigned(draft.balance) == null) result.balance = "Enter the balance, like 12,500.00, or -8,200.00 for money owed.";
  if (!parseDay(draft.date)) result.date = "Choose a date.";
  return result;
}

// MARK: Saving

/// Saving one account, category, balance update, recurring item, goal, or event, on the same terms as a transaction: read the
/// latest first, all or nothing, and never over someone else's change.
export class ItemSession extends SaveSession {
  constructor({ noun, item, group, isForm = true, ...rest }) {
    super({ noun, main: item?.id ?? newRecordName(), original: new Map(group.map((r) => [r.recordName, r])), ...rest });
    Object.assign(this, { item, isForm });
    if (!isForm) Object.assign(this.messages, {
      deleted: `This ${noun} was just deleted in the app or on another device, so nothing was changed.`,
      changed: `This ${noun} was just changed in the app or on another device, so your change wasn’t saved. The latest version is showing now; try again if it still needs the change.`,
    });
  }

  pointers() { return []; }

  /// Brings in other records this change touches, as they are now.
  adopt(records) {
    const add = (map) => new Map([...records.map((r) => [r.recordName, r]), ...map]);
    this.original = add(this.original);
    this.base = add(this.base);
  }

  /// A button has no form to stay open and try again from, and pressing it twice could do the same
  /// thing twice. So when iCloud's answer gets lost, find out right away whether it was saved.
  async send(target, categories, isRemoval) {
    const result = await super.send(target, categories, isRemoval);
    if (this.isForm || !result.problem || !this.isUnsure || Object.values(this.messages).includes(result.problem)) return result;
    const problem = await this.catchUp();
    if (!this.getModel()) return {};
    if (problem === "offline") return { problem: "iCloud can’t be reached, so it isn’t clear whether this was saved. Check your connection, then choose Refresh to see before trying again." };
    const isDone = (!problem || (isRemoval && problem === "deleted")) && matches(this.base, target());
    return isDone ? this.saved(target()) : result;
  }

  /// A new record that keeps its ID and creation date when a save is tried again.
  make(entity, name, fields) {
    const record = newRecord(entity, name, fields);
    if (!this.made.has(name)) this.made.set(name, record);
    for (const key of ["CD_id", "CD_createdAt"]) if (record.fields[key]) record.fields[key] = this.made.get(name).fields[key];
    return record;
  }

  /// `plan(model)` returns the records to end up with, or { problem }.
  async saveAs(plan) {
    const problem = await this.catchUp();
    if (problem) return { problem: this.messages[problem] };
    const model = this.getModel();
    if (!model) return {};
    const records = plan(model);
    return records.problem ? records : this.finish(await this.send(() => records, []));
  }

  /// Undoing something added on its own takes it away again; edits.js leaves it if it's in use.
  finish(result) {
    if (result.step) result.step.isWholeItem = true;
    return result;
  }

  /// Deletes the item with what's its own. What used it stays, without the link to it.
  removeDetaching(isOwn, link, tooMany) {
    return this.removeWith(() => {
      const own = [...this.base.values()].filter((r) => r.recordName === this.main || isOwn(r));
      const users = usersOf(this.records, this.main);
      if (own.length + users.length > mostTogether) return { problem: tooMany };
      this.base = this.original = new Map([...own, ...users].map((r) => [r.recordName, r]));
      return new Map(users.map((r) => {
        const { [link]: _, ...fields } = r.fields;
        return [r.recordName, { ...r, fields }];
      }));
    });
  }

  /// Deletes the item. `left()` returns the records that stay, changed.
  async removeWith(left = () => new Map()) {
    const problem = await this.catchUp();
    if (problem === "deleted") {
      // Gone already: by an earlier try that did go through, or by someone else.
      const target = this.sent.at(-1);
      if (!target || !matches(this.base, target)) return {};
      return this.finish({ step: stepBetween(this.original, target), parts: { of: this.main, names: [] } });
    }
    if (problem) return { problem: this.messages[problem] };
    if (!this.getModel()) return {};
    const records = left();
    return records.problem ? records : this.finish(await this.send(() => records, [], true));
  }
}

export class AccountSession extends ItemSession {
  constructor({ account = null, ...rest }) {
    super({ noun: "account", item: account, group: account ? [account.record] : [], ...rest });
  }
  save(draft) { return this.saveAs((model) => plannedAccount(this, draft, model)); }
}

export class CategorySession extends ItemSession {
  constructor({ category = null, ...rest }) {
    super({ noun: "category", item: category, group: category ? [category.record, ...category.budgetRecords] : [], ...rest });
    /// The record names of amounts added for single months, kept while the form is open.
    this.monthNames = {};
  }

  /// An amount added for a month in the app doesn't change the category's own record.
  pointers() {
    const names = new Set(partNames(this.records, this.main));
    return this.records.filter((r) => names.has(r.recordName));
  }

  save(draft) {
    return this.saveAs((model) => (isDuplicate(draft, model, this.main)
      ? { problem: `${fullNameOf(draft)} already exists. Choose another name.` } : plannedCategory(this, draft, model)));
  }

  /// Deletes the category and its budgets. What used it stays, with no category.
  remove() {
    return this.removeDetaching((r) => r.recordType === "CD_BudgetAmount", "CD_category", tooMany);
  }
}

export const tooMany = "Too many transactions use this category to delete it on the website. Hide it instead, or delete it in the app.";

export class UpdateSession extends ItemSession {
  constructor({ account, snapshot = null, ...rest }) {
    super({ noun: "balance update", item: snapshot, group: snapshot ? [snapshot.record] : [], ...rest });
    this.account = account;
  }

  save(draft) {
    return this.saveAs((model) => {
      if (!model.accounts.some((a) => a.id === this.account.id)) return { problem: "This account was just deleted in the app or on another device." };
      return new Map([[this.main, this.make("BalanceSnapshot", this.main, {
        account: field.string(this.account.id), date: field.date(parseDay(draft.date)), balanceCents: field.int(parseSigned(draft.balance)),
      })]]);
    });
  }

  remove() { return this.removeWith(); }
}
