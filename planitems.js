// Adding and changing the Plan section's items: recurring items with their payments, savings
// goals, upcoming events, and the Business Expense settings. Follows the app's RecurringDraft,
// RecurringScheduler, GoalWriter, EventEditorView, and BusinessSettingsView. The forms are in
// planforms.js.

import { anchorDay, estimatedAmount, historyEstimate, nextDate, recurringName } from "./calc.js";
import { addMonths, dayKey, daysInMonth, noon, normalize, startOfDay, today } from "./dates.js";
import { matchingType, parseDay } from "./draft.js";
import { groupOf, planned } from "./edits.js";
import { ItemSession, parsePlain, parseRate, mostTogether, withFields } from "./items.js";
import { plainMoney, shortDate } from "./ui.js";
import { field, newRecordName } from "./write.js";

/// Whether any of some fields changed since the form opened; for something new, all have.
const comparing = (was, draft, isNew) => (...keys) => isNew || keys.some((key) => JSON.stringify(draft[key]) !== JSON.stringify(was[key]));
const optional = (id) => (id ? field.string(id) : null);
const badAmount = "Enter an amount, like 45.00.";

// MARK: Recurring items

/// An item as its form shows it. An estimated amount shows what it comes to now.
export function recurringDraft(model, item = null) {
  const cents = item ? estimatedAmount(model, item) : 0;
  const direction = cents > 0 ? "in" : "out";
  const isTransfer = item?.transferAccount != null;
  return {
    isTransfer, accountID: item?.account?.id ?? "", transferAccountID: item?.transferAccount?.id ?? "",
    payee: item?.payee ?? "", type: item && !isTransfer ? item.type : matchingType("debit", direction), direction,
    categoryID: item?.category?.id ?? null, amount: item ? plainMoney(Math.abs(cents)) : "", amountMode: item?.amountMode ?? "fixed",
    frequency: item?.frequency ?? "monthly", nextDate: dayKey(item?.nextDate ?? today()),
    hasEndDate: item?.endDate != null, endDate: dayKey(item?.endDate ?? today()),
    isActive: item?.isActive ?? true, remind: item?.remind ?? true, notes: item?.notes ?? "",
    /// Amounts for single payments, by day; blank uses the regular one.
    scheduled: Object.fromEntries([...(item?.scheduledAmounts ?? [])].map(([day, amount]) => [day, plainMoney(Math.abs(amount))])),
  };
}

/// What the chosen estimate comes to with what's in the form, and what it's based on.
export function draftEstimate(model, draft, item) {
  if (draft.amountMode === "fixed") return { note: null };
  const account = model.accounts.find((a) => a.id === draft.accountID);
  if (!account) return { note: "Choose an account to estimate from its cleared payments." };
  const cents = draft.isTransfer && !item ? null
    : historyEstimate(model, { mode: draft.amountMode, account, payee: draft.payee, item: draft.isTransfer ? item : null });
  if (cents != null) {
    const basis = draft.amountMode === "average" ? "the average of the last 3 cleared payments" : "the most recent cleared payment";
    return { cents, note: `Updated from ${basis}. It recalculates each time a payment clears.` };
  }
  return { note: draft.isTransfer ? "No history yet. The amount above is used until this transfer has cleared payments."
    : `No cleared payments to ${draft.payee.trim() ? `“${draft.payee.trim()}”` : "this payee"} from this account yet. The amount above is used until there are.` };
}

const pendingOf = (model, item) => model.transactions.filter((t) => item && t.recurringItem?.id === item.id && !t.isCleared);

/// The next 12 payments, [{ day, isPending }]: ones already pending in a register, then ones to
/// come (RecurringDraft.upcomingDates).
export function upcomingPayments(model, draft, was, item, count = 12) {
  const now = dayKey(today());
  const pending = new Set(pendingOf(model, item).filter((t) => t.account === item.account).map((t) => dayKey(t.date)).filter((day) => day >= now));
  const days = new Set(pending);
  let date = parseDay(draft.nextDate);
  const end = draft.hasEndDate ? parseDay(draft.endDate) : null;
  const keepsAnchor = item && draft.frequency === was.frequency && draft.nextDate === was.nextDate;
  const anchor = keepsAnchor ? anchorDay(item) : date?.getDate();
  while (date && days.size < count && !(end && date > end)) {
    if (dayKey(date) >= now) days.add(dayKey(date));
    date = nextDate(draft.frequency, date, anchor);
  }
  return [...days].sort().slice(0, count).map((day) => ({ day, isPending: pending.has(day) }));
}

export function recurringProblems(draft, days) {
  const result = {};
  if (!draft.accountID) result.accountID = "Choose an account.";
  if (draft.isTransfer) {
    if (!draft.transferAccountID) result.transferAccountID = "Choose the other account.";
    else if (draft.transferAccountID === draft.accountID) result.transferAccountID = "Choose a different account from the one above.";
  } else if (!draft.payee.trim()) result.payee = "Enter who the money goes to or comes from.";
  if (parsePlain(draft.amount) == null) result.amount = badAmount;
  if (!parseDay(draft.nextDate)) result.nextDate = "Choose a date.";
  if (draft.hasEndDate && !parseDay(draft.endDate)) result.endDate = "Choose a date.";
  for (const { day } of days) if (parsePlain(draft.scheduled[day] ?? "") == null) result[`scheduled-${day}`] = "Enter an amount, or leave it blank to use the regular one.";
  return result;
}

const signed = (text, direction) => ((parsePlain(text) ?? 0) * (direction === "out" ? -1 : 1)) || 0;

/// What "Skip" does now: takes the earliest pending payment out of the register, or moves on past
/// the next date (RecurringScheduler.skipNextOccurrence).
export function nextSkip(model, item) {
  const start = startOfDay(today());
  const transaction = pendingOf(model, item).filter((t) => t.date >= start).sort((a, b) => a.date - b.date || (a.account === item.account ? -1 : 1))[0] ?? null;
  return { transaction, date: transaction?.date ?? item.nextDate };
}

export const tooManyPayments = "Too many transactions came from this item to delete it on the website. Turn off Active instead, or delete it in the app.";

export class RecurringSession extends ItemSession {
  /// `was` is the draft the form started from.
  constructor({ item = null, was, ...rest }) {
    super({ noun: "recurring item", item, group: item ? [item.record] : [], ...rest });
    this.was = was;
  }

  save(draft) {
    return this.saveAs((model) => {
      const { item, was } = this;
      const changed = comparing(was, draft, !item);
      const hasAccount = (id) => model.accounts.some((a) => a.id === id);
      if (!hasAccount(draft.accountID) || (draft.isTransfer && !hasAccount(draft.transferAccountID))) return { problem: "That account was just deleted on another device. Choose another one." };
      if (!draft.isTransfer && draft.categoryID && !model.categories.some((c) => c.id === draft.categoryID)) return { problem: "That category was just deleted on another device. Choose another one." };
      const values = {
        ...(changed("isTransfer", "payee") && { payee: field.string(draft.isTransfer ? "" : draft.payee.trim()) }),
        ...(changed("accountID") && { account: field.string(draft.accountID) }),
        ...(changed("isTransfer", "transferAccountID") && { transferAccount: draft.isTransfer ? field.string(draft.transferAccountID) : null }),
        ...(changed("isTransfer", "type") && { typeRaw: field.string(draft.isTransfer ? "transfer" : draft.type) }),
        ...(changed("isTransfer", "categoryID") && { category: draft.isTransfer ? null : optional(draft.categoryID) }),
        ...(changed("amount", "amountMode", "direction") && { amountCents: field.int(signed(draft.amount, draft.direction)) }),
        ...(changed("amountMode") && { amountModeRaw: field.string(draft.amountMode) }),
        // Changing the schedule starts its day of the month over.
        ...(changed("frequency", "nextDate") && { firstDate: field.date(parseDay(draft.nextDate)) }),
        ...(changed("frequency") && { frequencyRaw: field.string(draft.frequency) }),
        ...(changed("nextDate") && { nextDate: field.date(parseDay(draft.nextDate)) }),
        ...(changed("hasEndDate", "endDate") && { endDate: draft.hasEndDate ? field.date(parseDay(draft.endDate)) : null }),
        ...(changed("isActive") && { isActive: field.bool(draft.isActive) }),
        ...(changed("remind") && { remind: field.bool(draft.remind) }),
        ...(changed("notes") && { notes: field.string(draft.notes) }),
      };
      const isRescheduled = changed("scheduled") || (Object.keys(draft.scheduled).length && changed("direction", "frequency", "nextDate", "hasEndDate", "endDate"));
      const schedule = new Map();
      if (isRescheduled) {
        // Only payments that are still listed keep an amount.
        const listed = model.recurring.find((r) => r.id === this.main) ?? item;
        for (const { day } of upcomingPayments(model, draft, was, listed)) {
          const cents = signed(draft.scheduled[day] ?? "", draft.direction);
          if (cents) schedule.set(day, cents);
        }
        values.scheduledAmountsRaw = schedule.size ? field.string([...schedule].map(([day, cents]) => `${day}=${cents}`).join(",")) : null;
      }
      const record = item ? withFields(item.record, values)
        : this.make("RecurringItem", this.main, { ledger: field.string(model.id), createdAt: field.date(new Date()), ...values });

      // Payments already waiting in a register get their scheduled amounts too.
      const waiting = pendingOf(model, item).filter((t) => t.account.id === draft.accountID && schedule.has(dayKey(t.date)) && t.amountCents !== schedule.get(dayKey(t.date)));
      this.adopt(waiting.flatMap((t) => [t.record, t.peer?.record].filter(Boolean)));
      const records = new Map(this.base).set(this.main, record);
      for (const t of waiting) {
        const cents = schedule.get(dayKey(t.date));
        records.set(t.id, withFields(t.record, { amountCents: field.int(cents) }));
        if (t.peer) records.set(t.peer.id, withFields(t.peer.record, { amountCents: field.int(-cents) }));
      }
      return records;
    });
  }

  /// Deletes the item. Payments it already added stay, no longer linked to it.
  remove() { return this.removeDetaching(() => false, "CD_recurringItem", tooManyPayments); }

  /// The item as it is after reading the latest, or { problem }.
  async latest() {
    const problem = await this.catchUp();
    if (problem) return { problem: this.messages[problem] };
    const model = this.getModel();
    const item = model?.recurring.find((r) => r.id === this.main);
    return item ? { model, item } : { problem: model ? this.messages.deleted : null };
  }

  /// The item with its next date moved on by one.
  movedOn(item) {
    return withFields(item.record, { nextDate: field.date(nextDate(item.frequency, normalize(item.nextDate), anchorDay(item))) });
  }

  /// Puts the next payment in the register right away, the way the app does
  /// (RecurringScheduler.addNextOccurrenceNow). It carries the same key, so the app won't add it again.
  async addNow() {
    const { problem, model, item } = await this.latest();
    if (!item) return { problem };
    if (!item.account || !item.nextDate) return { problem: "Choose an account and a next date for this item first." };
    const date = normalize(item.nextDate);
    const day = dayKey(date);
    const target = new Map(this.base).set(this.main, this.movedOn(item));
    const key = `recurring|${item.itemID}|${day}`;
    if (model.source.records.some((r) => r.fields.CD_importKey?.value === key)) return this.send(() => target, []);

    const cents = item.scheduledAmounts.get(day) ?? estimatedAmount(model, item);
    const names = { main: newRecordName(), peer: newRecordName(), categories: {} };
    const { records, categories } = planned({ transaction: null, names, made: this.made }, {
      accountID: item.account.id, type: item.transferAccount ? "transfer" : item.type, direction: cents <= 0 && item.amountCents <= 0 ? "out" : "in",
      amount: plainMoney(Math.abs(cents)), date: day, payee: item.payee, categoryID: item.category?.id ?? null, checkNumber: item.checkNumber,
      notes: item.notes, isCleared: false, isVerified: false, transferAccountID: item.transferAccount?.id ?? null, splits: [],
    }, model);
    const isOut = cents <= 0 && item.amountCents <= 0;
    for (const [name, record] of records) {
      const isPeer = name === names.peer;
      const amount = (isOut !== isPeer ? -Math.abs(cents) : Math.abs(cents)) || 0;
      target.set(name, withFields(record, {
        recurringItem: field.string(this.main), importKey: field.string(isPeer ? `${key}|peer` : key), needsReview: field.bool(true),
        // An amount of zero is a placeholder, like an unused card's payment.
        amountCents: field.int(amount), ...(item.who && { whoRaw: field.string(item.who) }),
      }));
    }
    return this.send(() => target, categories);
  }

  /// Skips the next payment, as long as it's still the one that was asked about.
  async skip(expected) {
    const { problem, model, item } = await this.latest();
    if (!item) return { problem };
    const { transaction } = nextSkip(model, item);
    if (transaction?.id !== expected.transaction?.id || transaction?.record.recordChangeTag !== expected.transaction?.record.recordChangeTag) return { problem: this.messages.changed };
    if (!transaction) return item.nextDate ? this.send(() => new Map(this.base).set(this.main, this.movedOn(item)), []) : {};
    const group = groupOf(transaction);
    this.adopt([...group.values()]);
    const target = new Map([...this.base].filter(([name]) => !group.has(name)));
    return this.send(() => target, []);
  }
}

/// Asked before skipping a payment that's already in a register.
export const skipQuestion = (item, { transaction }) =>
  `Skip ${recurringName(item)} on ${shortDate(transaction.date)}?\n\nThe pending ${transaction.peer ? "transfer" : "transaction"} for ${plainMoney(Math.abs(transaction.amountCents))} will be deleted from ${transaction.peer ? "both registers" : transaction.account.title}, and from the app on all your devices too. Undo can bring it back until you close this page.`;

// MARK: Savings goals

/// The icons the app offers for goals: its SF Symbol, the matching icon here, and a name for it.
export const goalSymbols = [
  ["target", "target", "Target"], ["house.fill", "loans", "House"], ["car.fill", "car", "Car"], ["airplane", "airplane", "Airplane"],
  ["gift.fill", "gift", "Gift"], ["graduationcap.fill", "cap", "Graduation Cap"], ["cross.case.fill", "medical", "Medical Bag"], ["shield.fill", "shield", "Shield"],
  ["wrench.and.screwdriver.fill", "tools", "Tools"], ["pawprint.fill", "paw", "Paw Print"], ["beach.umbrella.fill", "umbrella", "Beach Umbrella"], ["building.columns.fill", "bank", "Bank"],
];
export const goalIcon = (goal) => goalSymbols.find(([symbol]) => symbol === goal.symbolName)?.[1] ?? "target";

export const goalDraft = (goal = null) => ({
  name: goal?.name ?? "", symbolName: goal?.symbolName ?? "target", target: goal ? plainMoney(goal.targetCents) : "", saved: goal ? plainMoney(goal.savedCents) : "",
  hasDate: goal?.targetDate != null, targetDate: dayKey(goal?.targetDate ?? addMonths(today(), 12)), repeatsYearly: goal?.repeatsYearly ?? false,
  accountID: goal?.account?.id ?? "", notes: goal?.notes ?? "",
});

export function goalProblems(draft, was) {
  const result = {};
  if (!draft.name.trim()) result.name = "Enter a name for the goal.";
  if (!parsePlain(draft.target)) result.target = "Enter an amount above zero, like 3,600.00.";
  if (parsePlain(draft.saved) == null) result.saved = "Enter an amount, like 500.00, or leave it blank.";
  if (draft.hasDate) {
    const date = parseDay(draft.targetDate);
    // A date that has passed already can stay.
    if (!date || (date < today() && !(was.hasDate && draft.targetDate === was.targetDate))) result.targetDate = "Choose today or a later date.";
  }
  return result;
}

/// A goal the way a draft would leave it, for working out what to set aside.
export const previewGoal = (draft, goal) => ({
  targetCents: parsePlain(draft.target) ?? 0, savedCents: parsePlain(draft.saved) ?? 0,
  targetDate: draft.hasDate ? parseDay(draft.targetDate) : null, repeatsYearly: draft.repeatsYearly, createdAt: goal?.createdAt ?? null,
});

export class GoalSession extends ItemSession {
  constructor({ goal = null, ...rest }) {
    super({ noun: "goal", item: goal, group: goal ? [goal.record] : [], ...rest });
  }

  save(draft) {
    const { item } = this;
    const changed = comparing(goalDraft(item), draft, !item);
    return this.saveAs((model) => {
      if (draft.accountID && !model.accounts.some((a) => a.id === draft.accountID)) return { problem: "That account was just deleted on another device. Choose another one." };
      const values = {
        ...(changed("name") && { name: field.string(draft.name.trim()) }),
        ...(changed("symbolName") && { symbolName: field.string(draft.symbolName) }),
        ...(changed("target") && { targetCents: field.int(parsePlain(draft.target) ?? 0) }),
        ...(changed("saved") && { savedCents: field.int(parsePlain(draft.saved) ?? 0) }),
        ...(changed("hasDate", "targetDate") && { targetDate: draft.hasDate ? field.date(parseDay(draft.targetDate)) : null }),
        ...(changed("hasDate", "repeatsYearly") && { repeatsYearly: field.bool(draft.hasDate && draft.repeatsYearly) }),
        ...(changed("accountID") && { account: optional(draft.accountID) }),
        ...(changed("notes") && { notes: field.string(draft.notes) }),
      };
      return new Map([[this.main, item ? withFields(item.record, values)
        : this.make("SavingsGoal", this.main, { ledger: field.string(model.id), createdAt: field.date(new Date()), isArchived: field.bool(false), ...values })]]);
    });
  }

  change(values) { return this.saveAs(() => new Map([[this.main, withFields(this.item.record, values)]])); }

  /// Adds to what's been set aside, or takes from it.
  adjust(cents) { return this.change({ savedCents: field.int(Math.max(this.item.savedCents + cents, 0)) }); }

  setArchived(isArchived) { return this.change({ isArchived: field.bool(isArchived) }); }

  /// The money was spent on what it was for. A yearly goal starts over for next year; anything
  /// else is archived (GoalWriter.markPaid).
  markPaid() {
    const { targetCents, savedCents, repeatsYearly, targetDate } = this.item;
    return this.change({
      savedCents: field.int(Math.max(savedCents - targetCents, 0)),
      ...(repeatsYearly && targetDate ? { targetDate: field.date(normalize(addMonths(targetDate, 12))) } : { isArchived: field.bool(true) }),
    });
  }

  remove() { return this.removeWith(); }
}

// MARK: Upcoming events

/// The year saved for dates without one; a leap year, so February 29 is allowed.
const placeholderYear = 2000;
export const daysIn = (month) => daysInMonth(new Date(placeholderYear, Number(month) - 1, 1));

export function eventDraft(event = null) {
  const date = event?.date ?? today();
  return {
    name: event?.name ?? "", kind: event?.kind ?? "birthday", includesYear: event?.includesYear ?? false,
    date: dayKey(date), month: String(date.getMonth() + 1), day: String(date.getDate()), remind: event?.remind ?? true,
  };
}

const eventDate = (draft) => (draft.includesYear ? parseDay(draft.date) : noon(placeholderYear, Number(draft.month) - 1, Number(draft.day)));

export function eventProblems(draft, was) {
  const result = {};
  if (!draft.name.trim()) result.name = "Enter a name, like Alex’s Birthday.";
  if (draft.includesYear && !parseDay(draft.date) && !(was.includesYear && draft.date === was.date)) result.date = "Choose a date.";
  return result;
}

export class EventSession extends ItemSession {
  constructor({ event = null, ...rest }) {
    super({ noun: "event", item: event, group: event ? [event.record] : [], ...rest });
  }

  save(draft) {
    const { item } = this;
    const was = eventDraft(item);
    const changed = comparing(was, draft, !item);
    return this.saveAs((model) => {
      const values = {
        ...(changed("name") && { name: field.string(draft.name.trim()) }),
        ...(changed("kind") && { kindRaw: field.string(draft.kind) }),
        ...((changed("includesYear") || (draft.includesYear ? changed("date") : changed("month", "day"))) && { date: field.date(eventDate(draft)) }),
        ...(changed("includesYear") && { includesYear: field.bool(draft.includesYear) }),
        ...(changed("remind") && { remind: field.bool(draft.remind) }),
      };
      return new Map([[this.main, item ? withFields(item.record, values)
        : this.make("UpcomingEvent", this.main, { ledger: field.string(model.id), ...values })]]);
    });
  }

  remove() { return this.removeWith(); }
}

// MARK: Business Expense settings

export const showShare = (share) => `${(share * 100).toFixed(4)}%`;

/// A year's settings, starting from the most recent earlier year's when it has none of its own.
export const businessDraft = (setting) => ({ percent: showShare(setting?.homeOfficePercent ?? 0), payees: [...(setting?.payees ?? [])] });

export const businessProblems = (draft) => (parseRate(draft.percent) == null ? { percent: "Enter a percentage from 0 to 100, like 5.39." } : {});

/// Adds a payee unless it's there already, whatever the capitals.
export function withPayee(payees, name) {
  const added = name.trim();
  return !added || payees.some((p) => p.toLowerCase() === added.toLowerCase()) ? payees : [...payees, added];
}

export class BusinessSession extends ItemSession {
  /// `setting` is the year's own, or null when it doesn't have one yet; `was` is what the form started from.
  constructor({ year, setting = null, was, ...rest }) {
    super({ noun: "year’s settings", item: setting, group: setting ? [setting.record] : [], ...rest });
    Object.assign(this, { year, was });
    Object.assign(this.messages, {
      deleted: `The ${year} settings were just deleted in the app or on another device, so your change wasn’t saved. Choose Cancel to close them.`,
      changed: `The ${year} settings were just changed in the app or on another device, so your change wasn’t saved. Choose Cancel, then open them again to see the latest version.`,
    });
  }

  save(draft) {
    const changed = comparing(this.was, draft, !this.item);
    return this.saveAs((model) => {
      if (!this.item && model.businessSettings.some((s) => s.year === this.year && s.id !== this.main)) return { problem: this.messages.changed };
      const type = model.businessSettings.map((s) => s.record.fields.CD_homeOfficePercent?.type).find(Boolean);
      const share = this.item || draft.percent !== this.was.percent ? parseRate(draft.percent) : this.was.share ?? parseRate(draft.percent);
      const values = {
        ...(changed("percent") && { homeOfficePercent: field.double(share, type) }),
        ...(changed("payees") && { payees: field.string(draft.payees.join("\n")) }),
      };
      return new Map([[this.main, this.item ? withFields(this.item.record, values)
        : this.make("BusinessSetting", this.main, { ledger: field.string(model.id), year: field.int(this.year), ...values })]]);
    });
  }
}
