// The app's calculations, rule for rule: balances, registers, net worth history, upcoming bills,
// this month's cash flow and budget, projected low balances, and event countdowns. When a rule
// changes in the app, change it here too (the Swift type each copies is named on it).

import { addDays, addMonths, daysBetween, daysInMonth, dayKey, monthKey, noon, normalize, startOfDay, startOfMonth, today } from "./dates.js";
import { compareNames, frequencies, prettyName } from "./records.js";

/// Everything the pages read, worked out once each time the data arrives.
export function analyze(household) {
  const model = { ...household };
  model.openAccounts = household.accounts.filter((a) => !a.isClosed);
  model.registerAccounts = model.openAccounts.filter((a) => !a.isManual);
  model.balances = balances(household);
  model.balance = (account) => model.balances.get(account.id) ?? { cleared: 0, expected: 0, asOf: null };
  model.estimates = new Map();
  model.clearedByAccount = clearedHistory(household.transactions);
  return model;
}

// MARK: Balances (LedgerStore.computeBalances, ManualBalancePredictor)

function balances(household) {
  const result = new Map();
  for (const transaction of household.transactions) {
    const balance = result.get(transaction.account.id) ?? { cleared: 0, expected: 0, asOf: null };
    balance.expected += transaction.amountCents;
    if (transaction.isCleared) balance.cleared += transaction.amountCents;
    result.set(transaction.account.id, balance);
  }
  // Manual accounts: cleared is the last update; expected projects the recent trend to today.
  for (const account of household.accounts.filter((a) => a.isManual)) {
    const prediction = predictManual(account.snapshots);
    if (!prediction) continue;
    const latest = latestSnapshot(account.snapshots);
    result.set(account.id, {
      cleared: latest?.cents ?? prediction.balanceCents,
      expected: account.isClosed ? (latest?.cents ?? 0) : prediction.balanceCents,
      asOf: prediction.lastUpdate,
    });
  }
  return result;
}

const staleAfterDays = 120;

const latestSnapshot = (snapshots) => snapshots.reduce((latest, s) => (!latest || s.date > latest.date ? s : latest), null);

export function predictManual(snapshots, day = today()) {
  const sorted = [...snapshots].sort((a, b) => a.date - b.date);
  const latest = sorted.at(-1);
  if (!latest) return null;
  const daysSinceUpdate = Math.max(0, (day - latest.date) / 86_400_000);
  const flat = { balanceCents: latest.cents, monthlyChangeCents: 0, lastUpdate: latest.date };
  if (sorted.length < 2 || daysSinceUpdate > staleAfterDays) return flat;
  // Rate across up to the last three intervals smooths out one-off jumps.
  const base = sorted[Math.max(0, sorted.length - 4)];
  const spanDays = (latest.date - base.date) / 86_400_000;
  if (spanDays < 1) return flat;
  const perDay = (latest.cents - base.cents) / spanDays;
  return {
    balanceCents: latest.cents + Math.round(perDay * daysSinceUpdate),
    monthlyChangeCents: Math.round(perDay * 30),
    lastUpdate: latest.date,
  };
}

export function netWorth(model) {
  const values = model.openAccounts.map((a) => model.balance(a).expected);
  const assets = values.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const liabilities = values.filter((v) => v < 0).reduce((s, v) => s + v, 0);
  return { assets, liabilities, net: assets + liabilities };
}

/// A credit card with nothing owed and nothing pending.
export function isZeroBalanceCard(model, account) {
  if (account.kind !== "credit") return false;
  const balance = model.balance(account);
  return balance.cleared === 0 && balance.expected === 0;
}

// MARK: Net worth history (NetWorthHistory)

export function netWorthHistory(model, months = 12) {
  const thisMonth = startOfMonth(new Date());
  const ends = [];
  for (let offset = months; offset >= 1; offset--) ends.push(new Date(addMonths(thisMonth, -offset + 1) - 1));
  ends.push(new Date());

  const rows = model.transactions.filter((t) => !t.account.isManual).sort((a, b) => a.date - b.date);
  const totals = new Map();
  let index = 0;
  const points = ends.map((end) => {
    while (index < rows.length && rows[index].date <= end) {
      const row = rows[index];
      totals.set(row.account, (totals.get(row.account) ?? 0) + row.amountCents);
      index++;
    }
    let assets = 0;
    let liabilities = 0;
    const add = (cents, accountClass) => {
      if (accountClass === "liability" || cents < 0) liabilities += cents; else assets += cents;
    };
    for (const [account, cents] of totals) add(cents, account.accountClass);
    // Manual accounts: the latest update on or before the month end. An account with no update
    // in months has been paid off or closed, so it drops out.
    const staleCutoff = new Date(end - staleAfterDays * 86_400_000);
    for (const account of model.accounts.filter((a) => a.isManual)) {
      const latest = latestSnapshot(account.snapshots.filter((s) => s.date <= end));
      if (latest && latest.date >= staleCutoff) add(latest.cents, account.accountClass);
    }
    return { date: end, assets, liabilities, net: assets + liabilities };
  });
  // Today's point uses current balances, including predictions for manual accounts.
  const current = netWorth(model);
  Object.assign(points.at(-1), { assets: current.assets, liabilities: current.liabilities, net: current.net });
  return points;
}

// MARK: Registers (RegisterModel)

/// Rows newest first with running balances (for one account), in the app's register order:
/// newest day first, and within a day A to Z by To/From, then account, then newest entered.
export function registerRows(model, account) {
  const transactions = model.transactions.filter((t) => !account || t.account === account);
  transactions.sort((a, b) => {
    const day = startOfDay(a.date) - startOfDay(b.date);
    if (day !== 0) return day;
    const payee = compareNames(a.payee, b.payee);
    if (payee !== 0) return -payee;
    const name = compareNames(a.account.name, b.account.name);
    if (name !== 0) return -name;
    return a.createdAt - b.createdAt;
  });
  let running = 0;
  const day = today();
  const rows = transactions.map((t) => {
    running += t.amountCents;
    return {
      id: t.id,
      date: t.date,
      type: t.type,
      checkNumber: t.checkNumber,
      who: t.who,
      payee: t.payee,
      notes: t.notes,
      category: t.categoryLabel,
      accountName: t.account.title,
      account: t.account,
      amountCents: t.amountCents,
      balanceCents: account ? running : null,
      isCleared: t.isCleared,
      isPending: t.date > day,
      isLinked: t.peer != null,
      needsReview: t.needsReview,
    };
  });
  return rows.reverse();
}

/// The register's search (RegisterRow.matches).
export function rowMatches(row, query, formatMoney) {
  const q = query.toLowerCase();
  const abs = Math.abs(row.amountCents);
  return row.payee.toLowerCase().includes(q)
    || row.category.toLowerCase().includes(q)
    || row.notes.toLowerCase().includes(q)
    || row.checkNumber === query
    || formatMoney(abs).includes(query)
    || (abs / 100).toFixed(2).startsWith(query);
}

// MARK: Recurring items (RecurringScheduler, RecurrenceFrequency)

function nextDate(frequency, date, anchorDay) {
  switch (frequency) {
    case "weekly": return addDays(date, 7);
    case "biweekly": return addDays(date, 14);
    default: {
      const months = frequency === "quarterly" ? 3 : frequency === "annual" ? 12 : 1;
      const shifted = addMonths(date, months);
      if (anchorDay == null) return normalize(shifted);
      return noon(shifted.getFullYear(), shifted.getMonth(), Math.min(anchorDay, daysInMonth(shifted)));
    }
  }
}

const isLive = (item, date) => item.isActive && !(item.endDate && date > item.endDate);

/// Occurrence dates of an item that haven't been added to a register yet, through `end`.
export function occurrences(item, end, limit = 400) {
  if (!item.nextDate) return [];
  const anchorSource = item.firstDate ?? item.nextDate;
  const anchor = anchorSource ? anchorSource.getDate() : null;
  const dates = [];
  let date = normalize(item.nextDate);
  while (date <= end && isLive(item, date) && dates.length < limit) {
    dates.push(date);
    date = nextDate(item.frequency, date, anchor);
  }
  return dates;
}

/// Cleared transactions by account, newest first, for history-based estimates.
function clearedHistory(transactions) {
  const result = new Map();
  for (const t of transactions) {
    if (!t.isCleared) continue;
    if (!result.has(t.account)) result.set(t.account, []);
    result.get(t.account).push(t);
  }
  for (const list of result.values()) list.sort((a, b) => b.date - a.date);
  return result;
}

/// The amount for the payment on `date`: its scheduled amount if one is set, otherwise the
/// regular estimate. Signed for the item's account.
export function amountOn(model, item, date) {
  return item.scheduledAmounts.get(dayKey(date)) ?? estimatedAmount(model, item);
}

function estimatedAmount(model, item) {
  if (model.estimates.has(item)) return model.estimates.get(item);
  let result = item.amountCents;
  if (item.account && item.amountMode !== "fixed") {
    const history = model.clearedByAccount.get(item.account) ?? [];
    let matching;
    if (item.transferAccount) {
      matching = history.filter((t) => t.recurringItem === item);
    } else if (item.payee.trim()) {
      const payee = item.payee.toLowerCase();
      matching = history.filter((t) => t.payee.toLowerCase() === payee);
    } else {
      matching = [];
    }
    const recent = matching.slice(0, item.amountMode === "average" ? 3 : 1).map((t) => t.amountCents).filter((c) => c !== 0);
    // Swift's Int64 division rounds toward zero.
    if (recent.length) result = Math.trunc(recent.reduce((s, c) => s + c, 0) / recent.length);
  }
  model.estimates.set(item, result);
  return result;
}

export function recurringName(item) {
  if (item.transferAccount && item.account) {
    const from = item.amountCents <= 0 ? item.account : item.transferAccount;
    const to = item.amountCents <= 0 ? item.transferAccount : item.account;
    return `${from.title} → ${to.title}`;
  }
  return item.payee || "Untitled";
}

// MARK: Upcoming bills (UpcomingItem.list)

export function upcomingItems(model, days = 21) {
  const day = today();
  const start = startOfDay(day);
  const end = addDays(day, days);
  const tomorrow = addDays(start, 1);
  const items = [];

  // Pending transactions dated today or later. Transfers show once, from the sending side.
  for (const t of model.transactions) {
    if (t.isCleared || t.date < start || t.date > end) continue;
    // Everyday purchases entered today aren't upcoming bills.
    if (!t.recurringItem && t.date < tomorrow) continue;
    if (t.peer && t.amountCents > 0) continue;
    if (t.peer && t.amountCents === 0 && t.type === "credit") continue;
    const name = t.peer ? `${t.account.title} → ${t.peer.account.title}` : prettyName(t.payee);
    items.push({
      date: normalize(t.date), name, accountName: t.account.title, amountCents: t.amountCents,
      frequency: t.recurringItem?.frequency ?? null, isInRegister: true,
    });
  }
  // Recurring occurrences that haven't been added to a register yet.
  for (const item of model.recurring) {
    if (!item.isActive) continue;
    for (const date of occurrences(item, end)) {
      if (date < start) continue;
      items.push({
        date, name: recurringName(item), accountName: item.account?.title ?? "",
        amountCents: amountOn(model, item, date), frequency: item.frequency, isInRegister: false,
      });
    }
  }
  items.sort((a, b) => (a.date - b.date) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const item of items) {
    item.daysUntil = daysBetween(day, item.date);
    item.detail = [item.frequency ? frequencies[item.frequency] : (item.isInRegister ? "Pending" : null), item.accountName || null]
      .filter(Boolean).join(" · ");
  }
  return items;
}

export function countdownText(daysUntil) {
  if (daysUntil < 0) return "Overdue";
  if (daysUntil === 0) return "Today";
  if (daysUntil === 1) return "Tomorrow";
  return `In ${daysUntil} days`;
}

// MARK: This month (ActivityRow, InsightsReport, BudgetReport)

/// Transactions in [start, end) flattened for reports: a split counts each part in its own
/// category. Transfers and categories left out of the budget are marked as transfers.
function activity(model, start, end) {
  const rows = [];
  for (const t of model.transactions) {
    if (t.date < start || t.date >= end) continue;
    const row = (cents, category) => ({
      amountCents: cents,
      category,
      isCleared: t.isCleared,
      isTransfer: t.peer != null || (category?.excludeFromBudget ?? false),
    });
    if (t.splits.length === 0) rows.push(row(t.amountCents, t.category));
    else for (const split of t.splits) rows.push(row(split.amountCents, split.category));
  }
  return rows;
}

/// This month, cleared only, transfers left out: cash in and out, and the expense budget.
export function thisMonth(model) {
  const start = startOfMonth(new Date());
  const end = addMonths(start, 1);
  const rows = activity(model, start, end).filter((r) => r.isCleared && !r.isTransfer);
  const cashIn = rows.filter((r) => r.amountCents > 0).reduce((s, r) => s + r.amountCents, 0);
  const cashOut = -rows.filter((r) => r.amountCents < 0).reduce((s, r) => s + r.amountCents, 0);

  const totals = new Map();
  for (const row of rows) {
    if (row.category) totals.set(row.category, (totals.get(row.category) ?? 0) + row.amountCents);
  }
  const month = monthKey(start);
  let expenseBudget = 0;
  let expenseActual = 0;
  for (const category of model.categories) {
    if (category.excludeFromBudget || category.kind !== "expense") continue;
    expenseBudget += category.budgetAmounts.get(month) ?? category.monthlyBudgetCents;
    expenseActual -= totals.get(category) ?? 0;
  }
  return { start, cashIn, cashOut, net: cashIn - cashOut, expenseBudget, expenseActual };
}

// MARK: Projected low balances (DashboardView.projectedLows, BalanceForecast)

/// Cash accounts projected to go negative in the next 30 days, with their lowest balance.
export function projectedLows(model) {
  const accounts = model.registerAccounts.filter((a) => a.kind === "checking" || a.kind === "savings");
  if (accounts.length === 0) return [];
  const day = today();
  const end = addDays(day, 30);
  const startOfRange = startOfDay(day);
  const endOfRange = addDays(startOfDay(end), 1);
  const ids = new Set(accounts);

  const running = new Map();
  const changesByDay = new Map();
  const addChange = (date, account, cents) => {
    const key = startOfDay(date).getTime();
    if (!changesByDay.has(key)) changesByDay.set(key, new Map());
    const changes = changesByDay.get(key);
    changes.set(account, (changes.get(account) ?? 0) + cents);
  };
  for (const t of model.transactions) {
    if (!ids.has(t.account)) continue;
    if (t.date < startOfRange) running.set(t.account, (running.get(t.account) ?? 0) + t.amountCents);
    else if (t.date < endOfRange) addChange(t.date, t.account, t.amountCents);
  }
  for (const item of model.recurring) {
    if (!item.isActive) continue;
    const source = ids.has(item.account) ? item.account : null;
    const destination = ids.has(item.transferAccount) ? item.transferAccount : null;
    if (!source && !destination) continue;
    for (const date of occurrences(item, end)) {
      if (date < startOfRange) continue;
      const amount = amountOn(model, item, date);
      if (source) addChange(date, source, amount);
      if (destination) addChange(date, destination, -amount);
    }
  }

  const lows = new Map();
  for (let cursor = startOfRange; cursor < endOfRange; cursor = addDays(cursor, 1)) {
    for (const [account, change] of changesByDay.get(cursor.getTime()) ?? []) {
      running.set(account, (running.get(account) ?? 0) + change);
    }
    // Like the app, days from today's noon on (so today's own entries count from tomorrow).
    if (cursor < day) continue;
    for (const account of accounts) {
      const balance = running.get(account) ?? 0;
      const low = lows.get(account);
      if (!low || balance < low.balanceCents) lows.set(account, { balanceCents: balance, date: cursor });
    }
  }
  return accounts
    .map((account) => ({ account, low: lows.get(account) }))
    .filter((entry) => entry.low && entry.low.balanceCents < 0);
}

// MARK: Events (EventCountdown, NotificationScheduler.nextOccurrence)

export function eventCountdowns(model) {
  const day = today();
  return model.events
    .map((event) => {
      const next = nextOccurrence(event.date, day);
      if (!next) return null;
      const daysUntil = daysBetween(day, next);
      let years = null;
      if (event.includesYear && event.date) {
        let count = next.getFullYear() - event.date.getFullYear();
        if (new Date(event.date.getFullYear() + count, event.date.getMonth(), event.date.getDate()) > next) count -= 1;
        years = count > 0 ? count : null;
      }
      return { event, nextDate: next, daysUntil, years };
    })
    .filter(Boolean)
    .sort((a, b) => a.nextDate - b.nextDate);
}

function nextOccurrence(date, day) {
  if (!date) return null;
  const month = date.getMonth();
  for (const year of [day.getFullYear(), day.getFullYear() + 1]) {
    let d = date.getDate();
    if (month === 1 && d === 29 && daysInMonth(new Date(year, 1, 1)) === 28) d = 28;
    const candidate = noon(year, month, d);
    if (startOfDay(candidate) >= startOfDay(day)) return candidate;
  }
  return null;
}

export function eventCountdownText(daysUntil) {
  if (daysUntil === 0) return "Today";
  if (daysUntil === 1) return "Tomorrow";
  return `${daysUntil} days`;
}
