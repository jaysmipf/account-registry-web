// The app's calculations, rule for rule: balances, registers, net worth history, upcoming bills,
// this month's cash flow and budget, projected low balances, and event countdowns. When a rule
// changes in the app, change it here too (the Swift type each copies is named on it).

import { addDays, addMonths, daysBetween, daysInMonth, dayKey, monthKey, noon, normalize, startOfDay, startOfMonth, today } from "./dates.js";
import { compareNames, frequencies, perYear, prettyName, transactionTypes } from "./records.js";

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
      transaction: t,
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

/// The payment date after `date`, on the anchor day when the month has it.
export function nextDate(frequency, date, anchorDay) {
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

/// The day of the month an item's payments fall on.
export const anchorDay = (item) => (item.firstDate ?? item.nextDate)?.getDate() ?? null;

const isLive = (item, date) => item.isActive && !(item.endDate && date > item.endDate);

/// Occurrence dates of an item that haven't been added to a register yet, through `end`.
export function occurrences(item, end, limit = 400) {
  if (!item.nextDate) return [];
  const anchor = anchorDay(item);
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

export function estimatedAmount(model, item) {
  if (model.estimates.has(item)) return model.estimates.get(item);
  const { amountMode: mode, account, payee } = item;
  const result = historyEstimate(model, { mode, account, payee, item: item.transferAccount ? item : null }) ?? item.amountCents;
  model.estimates.set(item, result);
  return result;
}

/// The estimate from cleared payments, or null when the mode is fixed or there are none yet.
/// Transfers (`item`) look at the item's own payments; everything else goes by payee.
export function historyEstimate(model, { mode, account, payee, item }) {
  if (!account || mode === "fixed" || (!item && !payee.trim())) return null;
  const name = payee.toLowerCase();
  const recent = (model.clearedByAccount.get(account) ?? [])
    .filter((t) => (item ? t.recurringItem === item : t.payee.toLowerCase() === name))
    .slice(0, mode === "average" ? 3 : 1).map((t) => t.amountCents).filter((cents) => cents !== 0);
  // Swift's Int64 division rounds toward zero.
  return recent.length ? Math.trunc(recent.reduce((sum, cents) => sum + cents, 0) / recent.length) : null;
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
      isTransfer: t.peer != null, categoryGroup: t.category?.group ?? null,
      recurringItem: t.recurringItem, remind: t.recurringItem?.remind ?? false,
      isScheduledAmount: t.recurringItem?.scheduledAmounts.has(dayKey(t.date)) ?? false,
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
        isTransfer: item.transferAccount != null, categoryGroup: item.category?.group ?? null,
        recurringItem: item, remind: item.remind, isScheduledAmount: item.scheduledAmounts.has(dayKey(date)),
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

// MARK: This month (InsightsReport, BudgetReport)

/// This month, cleared only, transfers left out: cash in and out, and the expense budget.
export function thisMonth(model) {
  const start = startOfMonth(new Date());
  const end = addMonths(start, 1);
  const rows = activityRows(model, { start, end }, false).filter((r) => r.isCleared && !r.isTransfer);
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

// MARK: Report periods (ReportPeriod)

export const reportPeriods = [
  { key: "thisMonth", title: "This Month", comparison: "vs. Previous Month" },
  { key: "lastMonth", title: "Last Month", comparison: "vs. Previous Month" },
  { key: "nextMonth", title: "Next Month", comparison: "vs. Previous Month" },
  { key: "thisQuarter", title: "This Quarter", comparison: "vs. Previous Quarter" },
  { key: "lastQuarter", title: "Last Quarter", comparison: "vs. Previous Quarter" },
  { key: "thisYear", title: "This Year", comparison: "vs. Previous 12 Months" },
  { key: "lastYear", title: "Last Year", comparison: "vs. Previous 12 Months" },
  { key: "last12Months", title: "Last 12 Months", comparison: "vs. Previous 12 Months" },
];

/// Start (inclusive) and end (exclusive) of a period.
export function periodInterval(key, now = new Date()) {
  const month = startOfMonth(now);
  const year = new Date(now.getFullYear(), 0, 1);
  const quarter = addMonths(month, -(now.getMonth() % 3));
  switch (key) {
    case "lastMonth": return { start: addMonths(month, -1), end: month };
    case "nextMonth": return { start: addMonths(month, 1), end: addMonths(month, 2) };
    case "thisQuarter": return { start: quarter, end: addMonths(quarter, 3) };
    case "lastQuarter": return { start: addMonths(quarter, -3), end: quarter };
    case "thisYear": return { start: year, end: addMonths(year, 12) };
    case "lastYear": return { start: addMonths(year, -12), end: year };
    case "last12Months": return { start: addMonths(month, -11), end: addMonths(month, 1) };
    default: return { start: month, end: addMonths(month, 1) };
  }
}

/// Months in an interval as yyyymm keys.
export function monthsIn({ start, end }) {
  const keys = [];
  for (let cursor = start; cursor < end && keys.length < 240; cursor = addMonths(cursor, 1)) keys.push(monthKey(cursor));
  return keys;
}

/// The period of the same length just before this one, for comparisons.
export function previousInterval(key, now = new Date()) {
  const current = periodInterval(key, now);
  return { start: addMonths(current.start, -monthsIn(current).length), end: current.start };
}

// MARK: Activity for reports (ActivityRow.fetch)

/// Transactions in [start, end) flattened for reports (a split counts each part in its own
/// category), plus recurring occurrences not yet in a register when `includeEstimates` is on
/// and the interval reaches into the future. Transfers and categories left out of the budget
/// are marked as transfers: moving money, not earning or spending it.
export function activityRows(model, { start, end }, includeEstimates) {
  const rows = [];
  for (const t of model.transactions) {
    if (t.date < start || t.date >= end) continue;
    const row = (cents, category) => ({
      date: t.date,
      amountCents: cents,
      payee: t.payee,
      category,
      categoryName: category?.fullName ?? "Uncategorized",
      group: category?.group ?? "Uncategorized",
      account: t.account,
      isEstimated: false,
      isCleared: t.isCleared,
      isTransfer: t.peer != null || (category?.excludeFromBudget ?? false),
    });
    if (t.splits.length === 0) rows.push(row(t.amountCents, t.category));
    else for (const split of t.splits) rows.push(row(split.amountCents, split.category));
  }
  if (!includeEstimates || end <= new Date()) return rows;
  const lastDay = new Date(end - 1000);
  for (const item of model.recurring) {
    if (!item.isActive || item.transferAccount) continue;
    for (const date of occurrences(item, lastDay)) {
      if (date < start) continue;
      rows.push({
        date, amountCents: amountOn(model, item, date), payee: item.payee,
        category: item.category, categoryName: item.category?.fullName ?? "Uncategorized",
        group: item.category?.group ?? "Uncategorized", account: item.account,
        isEstimated: true, isCleared: false, isTransfer: item.category?.excludeFromBudget ?? false,
      });
    }
  }
  return rows;
}

// MARK: Insights (InsightsFilter, InsightsReport)

/// filter: { period, accounts: Set of account ids, groups: Set, vendor, includeTransfers, includePending }
export function insightsReport(model, filter) {
  const vendor = (filter.vendor ?? "").trim().toLowerCase();
  const matches = (row) => {
    if (!filter.includeTransfers && row.isTransfer) return false;
    if (!filter.includePending && !row.isCleared) return false;
    if (filter.accounts.size && !(row.account && filter.accounts.has(row.account.id))) return false;
    if (filter.groups.size && !filter.groups.has(row.group)) return false;
    if (vendor && !row.payee.toLowerCase().includes(vendor)) return false;
    return true;
  };
  const interval = periodInterval(filter.period);
  const rows = activityRows(model, interval, filter.includePending).filter(matches);
  const previous = activityRows(model, previousInterval(filter.period), filter.includePending).filter(matches);
  const outflows = rows.filter((r) => r.amountCents < 0);
  const inflows = rows.filter((r) => r.amountCents > 0);
  const sum = (list) => list.reduce((s, r) => s + r.amountCents, 0);

  const totals = (list, key) => {
    const byKey = new Map();
    for (const row of list) byKey.set(key(row), (byKey.get(key(row)) ?? 0) + row.amountCents);
    return [...byKey].map(([name, cents]) => ({ name, cents: Math.abs(cents) })).filter((t) => t.cents > 0).sort((a, b) => b.cents - a.cents);
  };
  const lines = (list) => {
    const byKey = new Map();
    for (const row of list) {
      const key = `${row.payee}|${row.categoryName}`;
      const line = byKey.get(key) ?? { vendor: row.payee, category: row.categoryName, cents: 0, count: 0 };
      line.cents += row.amountCents;
      line.count += 1;
      byKey.set(key, line);
    }
    return [...byKey.values()].map((l) => ({ ...l, cents: Math.abs(l.cents) }))
      .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : b.cents - a.cents));
  };
  const spendByGroup = (list) => {
    const result = new Map();
    for (const row of list) if (row.amountCents < 0) result.set(row.group, (result.get(row.group) ?? 0) - row.amountCents);
    return result;
  };
  const current = spendByGroup(rows);
  const before = spendByGroup(previous);
  const changes = [...new Set([...current.keys(), ...before.keys()])]
    .map((group) => ({ group, currentCents: current.get(group) ?? 0, previousCents: before.get(group) ?? 0 }))
    .map((c) => ({ ...c, deltaCents: c.currentCents - c.previousCents }))
    .sort((a, b) => compareNames(a.group, b.group));

  const cashOutCents = -sum(outflows);
  const cashInCents = sum(inflows);
  return {
    interval,
    cashOutCents,
    cashInCents,
    netCents: cashInCents - cashOutCents,
    spendingByGroup: totals(outflows, (r) => r.group),
    incomeByCategory: totals(inflows, (r) => r.categoryName),
    topVendors: totals(outflows, (r) => r.payee).slice(0, 10),
    topCategories: totals(outflows, (r) => r.categoryName).slice(0, 10),
    changes,
    debits: lines(outflows),
    credits: lines(inflows),
  };
}

export const compareGroups = compareNames;

/// Category groups, A to Z, for the filters.
export function categoryGroups(model) {
  return [...new Set(model.categories.map((c) => c.group).filter(Boolean))].sort(compareNames);
}

/// Payees, most used first, for the vendor field's suggestions.
export function payeeNames(model) {
  const counts = new Map();
  for (const t of model.transactions) {
    const name = t.payee.trim();
    if (name && !t.peer) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

// MARK: Trends (SpendingTrend)

/// Spending (money out) per month over the last `months` months, including this one.
/// subject: { kind: "all" } | { kind: "vendor", name } | { kind: "group", name }
export function spendingTrend(model, { subject, months, includeTransfers, includePending }) {
  const thisMonth = startOfMonth(new Date());
  const interval = { start: addMonths(thisMonth, -(months - 1)), end: addMonths(thisMonth, 1) };
  const name = subject.name?.toLowerCase();
  const rows = activityRows(model, interval, includePending).filter((row) => {
    if (!includeTransfers && row.isTransfer) return false;
    if (!includePending && !row.isCleared) return false;
    if (subject.kind === "vendor") return row.payee.toLowerCase() === name;
    if (subject.kind === "group") return row.group === subject.name;
    return true;
  });
  const byMonth = new Map();
  for (const row of rows) {
    if (row.amountCents < 0) byMonth.set(monthKey(row.date), (byMonth.get(monthKey(row.date)) ?? 0) - row.amountCents);
  }
  const list = monthsIn(interval).map((key) => ({ date: noon(Math.floor(key / 100), (key % 100) - 1, 1), cents: byMonth.get(key) ?? 0 }));
  const total = list.reduce((s, m) => s + m.cents, 0);
  let maximum = null;
  let minimum = null;
  for (const m of list) {
    if (!maximum || m.cents > maximum.cents) maximum = m;
    if (!minimum || m.cents < minimum.cents) minimum = m;
  }
  // Least-squares line through the monthly totals, for the trend overlay.
  let trendLine = null;
  if (list.length > 1) {
    const ys = list.map((m) => m.cents);
    const n = ys.length;
    const meanX = (n - 1) / 2;
    const meanY = total / n;
    let numerator = 0;
    let denominator = 0;
    ys.forEach((y, x) => { numerator += (x - meanX) * (y - meanY); denominator += (x - meanX) ** 2; });
    const slope = denominator === 0 ? 0 : numerator / denominator;
    const intercept = meanY - slope * meanX;
    trendLine = { start: intercept, end: intercept + slope * (n - 1) };
  }
  return { months: list, averageCents: list.length ? Math.trunc(total / list.length) : 0, maximum, minimum, trendLine };
}

// MARK: Balance forecast (BalanceForecast)

/// Day-by-day projected balances for some accounts: every register transaction (cleared or
/// pending) plus recurring occurrences not yet in a register. Days start at midnight.
export function buildForecast(model, accounts, start, end) {
  const ids = new Set(accounts);
  const startOfRange = startOfDay(start);
  const endOfRange = addDays(startOfDay(end), 1);

  // Opening balances: everything before the first day.
  const running = new Map();
  const entriesByDay = new Map();
  const addEntry = (entry) => {
    const key = entry.date.getTime();
    if (!entriesByDay.has(key)) entriesByDay.set(key, []);
    entriesByDay.get(key).push(entry);
  };
  for (const t of model.transactions) {
    if (!ids.has(t.account)) continue;
    if (t.date < startOfRange) running.set(t.account, (running.get(t.account) ?? 0) + t.amountCents);
    else if (t.date < endOfRange) {
      addEntry({ date: startOfDay(t.date), account: t.account, payee: t.payee, amountCents: t.amountCents, status: t.isCleared ? "cleared" : "pending" });
    }
  }
  // Recurring occurrences not yet in a register.
  for (const item of model.recurring) {
    if (!item.isActive) continue;
    const source = ids.has(item.account) ? item.account : null;
    const destination = ids.has(item.transferAccount) ? item.transferAccount : null;
    if (!source && !destination) continue;
    const name = recurringName(item);
    for (const date of occurrences(item, end)) {
      if (date < startOfRange) continue;
      const amount = amountOn(model, item, date);
      const day = startOfDay(date);
      if (source) addEntry({ date: day, account: source, payee: name, amountCents: amount, status: "estimated" });
      if (destination) addEntry({ date: day, account: destination, payee: name, amountCents: -amount, status: "estimated" });
    }
  }

  const days = [];
  for (let cursor = startOfRange; cursor < endOfRange; cursor = addDays(cursor, 1)) {
    const entries = entriesByDay.get(cursor.getTime()) ?? [];
    const changes = new Map();
    for (const entry of entries) changes.set(entry.account, (changes.get(entry.account) ?? 0) + entry.amountCents);
    for (const [account, change] of changes) running.set(account, (running.get(account) ?? 0) + change);
    const balances = new Map(accounts.map((a) => [a, running.get(a) ?? 0]));
    const totalChange = [...changes.values()].reduce((sum, c) => sum + c, 0);
    days.push({ date: cursor, balances, changes, entries, totalChange });
  }
  return { accounts, days };
}

/// The lowest balance from today forward. Like the app, days count from today's noon, so the
/// first day considered is tomorrow's.
export function lowestBalance(forecast, account, day = today()) {
  let low = null;
  for (const d of forecast.days) {
    if (d.date < day) continue;
    const balance = d.balances.get(account);
    if (balance != null && (!low || balance < low.balanceCents)) low = { balanceCents: balance, date: d.date };
  }
  return low;
}

export function balanceOn(forecast, account, date) {
  return forecast.days.find((d) => d.date.getFullYear() === date.getFullYear() && d.date.getMonth() === date.getMonth() && d.date.getDate() === date.getDate())?.balances.get(account) ?? null;
}

/// Cash accounts projected to go negative in the next 30 days (DashboardView.projectedLows).
export function projectedLows(model) {
  const accounts = model.registerAccounts.filter((a) => a.kind === "checking" || a.kind === "savings");
  if (accounts.length === 0) return [];
  const day = today();
  const forecast = buildForecast(model, accounts, day, addDays(day, 30));
  return accounts
    .map((account) => ({ account, low: lowestBalance(forecast, account, day) }))
    .filter((entry) => entry.low && entry.low.balanceCents < 0);
}

/// The forecast page's range: from the start of last week (Sunday) through `weeks` weeks ahead.
export function forecastRange(weeks) {
  const now = startOfDay(new Date());
  const thisWeek = addDays(now, -now.getDay());
  const start = addDays(thisWeek, -7);
  return { start, end: addDays(start, weeks * 7 + 6) };
}

// MARK: Recurring overview (RecurringOverview)

export function recurringOverview(model) {
  const active = model.recurring.filter((item) => item.isActive);
  const monthly = (item) => (estimatedAmount(model, item) * perYear[item.frequency]) / 12;
  const sum = (items) => Math.trunc(items.reduce((total, item) => total + monthly(item), 0));
  const bills = active.filter((item) => !item.transferAccount && item.amountCents < 0);
  const income = active.filter((item) => !item.transferAccount && item.amountCents > 0);
  const subscriptions = bills.filter((item) => item.isSubscription);

  const upcoming = upcomingItems(model, 30);
  const dueBills = upcoming.filter((item) => !item.isTransfer && item.amountCents < 0);

  const days = new Map();
  for (const item of upcoming) {
    if (item.isTransfer) continue;
    const key = dayKey(item.date);
    const totals = days.get(key) ?? { billsCents: 0, incomeCents: 0 };
    if (item.amountCents < 0) totals.billsCents += item.amountCents; else totals.incomeCents += item.amountCents;
    days.set(key, totals);
  }

  // This Week, Next Week, and Later, by calendar weeks starting Sunday.
  const day = today();
  const nextWeek = addDays(startOfDay(day), 7 - day.getDay());
  const weekAfter = addDays(nextWeek, 7);
  const weeks = [
    { title: "This Week", items: upcoming.filter((i) => i.date < nextWeek) },
    { title: "Next Week", items: upcoming.filter((i) => i.date >= nextWeek && i.date < weekAfter) },
    { title: "Later", items: upcoming.filter((i) => i.date >= weekAfter) },
  ].filter((w) => w.items.length > 0);

  const incomePerMonth = sum(income);
  const billsPerMonth = sum(bills);
  return {
    activeCount: active.length,
    incomePerMonth,
    billsPerMonth,
    leftOverPerMonth: incomePerMonth + billsPerMonth,
    dueBillsCents: dueBills.reduce((total, item) => total + item.amountCents, 0),
    dueBillsCount: dueBills.length,
    subscriptionsPerMonth: sum(subscriptions),
    subscriptionCount: subscriptions.length,
    upcoming,
    weeks,
    days,
    monthly,
  };
}

/// The last upcoming payment with a scheduled amount, if any.
export function lastScheduledDate(item) {
  const day = dayKey(today());
  const keys = [...item.scheduledAmounts.keys()].filter((k) => k >= day).sort();
  if (!keys.length) return null;
  const [y, m, d] = keys.at(-1).split("-").map(Number);
  return noon(y, m - 1, d);
}

// MARK: Liabilities (LiabilityMetrics, LedgerStore.liabilityMetrics)

/// Swift's .rounded(): halves round away from zero.
const round = (value) => Math.sign(value) * Math.round(Math.abs(value));
const addMonthsToToday = (months) => addMonths(today(), months);

/// Average purchases per month on a card over the last `months` full months.
function averageMonthlySpend(model, account, months) {
  const thisMonth = startOfMonth(new Date());
  const start = addMonths(thisMonth, -months);
  let total = 0;
  for (const t of model.transactions) {
    if (t.account === account && t.amountCents < 0 && t.date >= start && t.date < thisMonth && !t.peer) total += t.amountCents;
  }
  return Math.trunc(-total / months);
}

/// Estimates for one credit card or loan, following the sheet's Liabilities tab.
export function liabilityMetrics(model, account, spendMonths) {
  const m = {
    // Statements (and the sheet) use the last posted or entered balance.
    balanceCents: model.balance(account).cleared,
    creditLimitCents: account.creditLimitCents,
    apr: account.apr,
    paymentMethod: account.paymentMethod,
    fixedPaymentCents: account.fixedPaymentCents,
    escrowCents: account.monthlyEscrowCents,
    monthlySpendCents: account.kind === "credit" ? averageMonthlySpend(model, account, spendMonths) : 0,
  };
  m.owed = Math.max(0, -m.balanceCents);
  m.usage = m.creditLimitCents > 0 ? m.owed / m.creditLimitCents : null;
  // Interest for a 30-day cycle at the daily periodic rate, as the sheet calculates it.
  m.monthlyInterestCents = round((m.owed * m.apr) / 365 * 30);
  m.monthlyCostCents = m.monthlyInterestCents + m.escrowCents;
  m.payment = (method) => {
    switch (method) {
      case "payInFull": return m.owed;
      case "fixedPayment": return Math.min(m.fixedPaymentCents, m.owed + m.monthlyCostCents);
      case "percent3": return round(m.owed * 0.03);
      case "sixEqual": return round(m.owed / 6);
      default: return round(m.owed / 12);
    }
  };
  m.balanceAfter = (method) => m.balanceCents + m.payment(method) - (method === "payInFull" ? m.escrowCents : m.monthlyCostCents) - m.monthlySpendCents;
  m.option = (method) => {
    const after = m.balanceAfter(method);
    return { method, paymentCents: m.payment(method), balanceAfterCents: after, changeCents: after - m.balanceCents, payoff: simulatePayoff(m, method) };
  };
  // The methods worth comparing: fixed only when a fixed amount is set.
  m.options = () => ["payInFull", "fixedPayment", "percent3", "sixEqual", "twelveEqual"]
    .filter((method) => method !== "fixedPayment" || m.fixedPaymentCents > 0).map(m.option);
  m.estimatedPaymentCents = m.payment(m.paymentMethod);
  m.balanceAfterPaymentCents = m.balanceAfter(m.paymentMethod);
  m.changeCents = m.balanceAfterPaymentCents - m.balanceCents;
  m.chosenOption = m.option(m.paymentMethod);
  return m;
}

/// Month by month: interest accrues, typical spending adds to the balance, and the payment
/// covers escrow first, then interest and principal. { kind: "paidOff" | "revolving" | "never" }
/// or { kind: "months", months, interestCents, date }.
function simulatePayoff(m, method) {
  if (method === "payInFull") return { kind: m.owed === 0 && m.monthlySpendCents === 0 ? "paidOff" : "revolving" };
  if (m.owed <= 0) return { kind: "paidOff" };
  const monthlyRate = m.apr / 12;
  const level = method === "fixedPayment" ? m.fixedPaymentCents : method === "sixEqual" ? m.owed / 6 : method === "twelveEqual" ? m.owed / 12 : 0;
  let balance = m.owed;
  let interestPaid = 0;
  for (let month = 1; month <= 600; month++) {
    const interest = balance * monthlyRate;
    interestPaid += interest;
    balance += interest + m.monthlySpendCents;
    // A 3% minimum shrinks with the balance; cards set a floor of about $25.
    const payment = method === "percent3" ? Math.max(balance * 0.03, Math.min(2_500, balance)) : level;
    const towardBalance = payment - m.escrowCents;
    if (!(towardBalance > interest + m.monthlySpendCents || towardBalance >= balance)) return { kind: "never" };
    balance -= Math.min(towardBalance, balance);
    if (balance < 1) return { kind: "months", months: month, interestCents: round(interestPaid), date: addMonthsToToday(month) };
  }
  return { kind: "never" };
}

// MARK: Payoff plan (DebtPayoffPlan)

export const payoffStrategies = {
  avalanche: { title: "Avalanche", explanation: "Highest interest rate first. Pays the least interest overall." },
  snowball: { title: "Snowball", explanation: "Smallest balance first. Clears whole debts sooner, for quick wins." },
};

/// Every debt keeps its current payment, the extra goes to one debt at a time, and a paid-off
/// debt's payment rolls into the next. Assumes no new charges; cards paid in full are left out.
export function payoffPlan(model, { strategy, extraCents, includesMortgage, spendMonths }) {
  const debts = model.openAccounts.filter((a) => a.accountClass === "liability").flatMap((account) => {
    const metrics = liabilityMetrics(model, account, spendMonths);
    if (metrics.owed <= 0 || metrics.paymentMethod === "payInFull") return [];
    const isMortgage = account.kind === "mortgage";
    if (!includesMortgage && isMortgage) return [];
    return [{
      id: account.id, name: account.title, owedCents: metrics.owed, apr: metrics.apr,
      paymentCents: metrics.estimatedPaymentCents, escrowCents: metrics.escrowCents,
      isPercentMinimum: metrics.paymentMethod === "percent3", isMortgage,
    }];
  });
  const other = strategy === "avalanche" ? "snowball" : "avalanche";
  return {
    debts,
    strategy,
    extraCents,
    monthlyBudgetCents: debts.reduce((s, d) => s + d.paymentCents, 0) + extraCents,
    plan: simulateDebts(debts, strategy, extraCents, true),
    alternative: simulateDebts(debts, other, extraCents, true),
    currentPaymentsOnly: simulateDebts(debts, strategy, 0, false),
  };
}

function simulateDebts(debts, strategy, extraCents, rollsOver, maxMonths = 600) {
  const compare = (a, b) => {
    const [x, y] = [debts[a], debts[b]];
    if (strategy === "avalanche") return x.apr !== y.apr ? y.apr - x.apr : x.owedCents - y.owedCents;
    return x.owedCents !== y.owedCents ? x.owedCents - y.owedCents : y.apr - x.apr;
  };
  const order = debts.map((_, i) => i).sort(compare);
  const balance = debts.map((d) => d.owedCents);
  const interest = debts.map(() => 0);
  const paidOffMonth = debts.map(() => null);
  const budget = debts.reduce((s, d) => s + d.paymentCents, 0) + extraCents;
  const balances = [Math.trunc(balance.reduce((s, b) => s + b, 0))];
  let finishedMonth = null;

  for (let month = 1; month <= maxMonths; month++) {
    let available = rollsOver ? budget : 0;
    debts.forEach((d, i) => {
      if (balance[i] > 0) {
        const charge = (balance[i] * d.apr) / 12;
        balance[i] += charge;
        interest[i] += charge;
      }
    });
    // Each debt's own payment, after escrow.
    debts.forEach((d, i) => {
      const base = d.isPercentMinimum ? Math.max(balance[i] * 0.03, Math.min(2_500, balance[i])) : d.paymentCents;
      if (balance[i] <= 0) return;
      const paid = Math.min(Math.max(base - d.escrowCents, 0), balance[i]);
      balance[i] -= paid;
      if (rollsOver) available -= paid + d.escrowCents;
    });
    // The rest of the budget goes to the strategy's next debt, then the one after.
    if (rollsOver) {
      // Escrow keeps being paid on a finished mortgage's house, so it isn't freed up.
      debts.forEach((d, i) => { if (balance[i] <= 0 && paidOffMonth[i] != null) available -= d.escrowCents; });
      for (const i of order) {
        if (!(available > 0.5 && balance[i] > 0)) continue;
        const paid = Math.min(available, balance[i]);
        balance[i] -= paid;
        available -= paid;
      }
    }
    debts.forEach((_, i) => {
      if (balance[i] < 1 && paidOffMonth[i] == null) { balance[i] = 0; paidOffMonth[i] = month; }
    });
    balances.push(Math.trunc(balance.reduce((s, b) => s + b, 0)));
    if (balance.every((b) => b <= 0)) { finishedMonth = month; break; }
  }
  const results = debts.map((debt, i) => ({
    debt, months: paidOffMonth[i], interestCents: round(interest[i]),
    payoffDate: paidOffMonth[i] == null ? null : addMonthsToToday(paidOffMonth[i]),
  })).sort((a, b) => ((a.months ?? Infinity) - (b.months ?? Infinity)) || (a.debt.name < b.debt.name ? -1 : a.debt.name > b.debt.name ? 1 : 0));
  return {
    results,
    totalInterestCents: round(interest.reduce((s, v) => s + v, 0)),
    months: finishedMonth,
    debtFreeDate: finishedMonth == null ? null : addMonthsToToday(finishedMonth),
    balances,
  };
}

/// "2 years, 3 months".
export function duration(months) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [];
  if (years > 0) parts.push(years === 1 ? "1 year" : `${years} years`);
  if (rest > 0 || years === 0) parts.push(rest === 1 ? "1 month" : `${rest} months`);
  return parts.join(", ");
}

// MARK: Savings goals (GoalProgress)

/// Where a goal stands: what's left, what to set aside each month to be ready by its date, and
/// whether it's on track. status: funded, onTrack, behind (with behindCents), noDate, pastDue.
export function goalProgress(goal, day = today()) {
  const targetDate = goal.targetDate ? normalize(goal.targetDate) : null;
  // Saving started the previous year's date for a yearly goal, else when it was made.
  const startDate = goal.repeatsYearly && targetDate
    ? normalize(new Date(targetDate.getFullYear() - 1, targetDate.getMonth(), Math.min(targetDate.getDate(), daysInMonth(new Date(targetDate.getFullYear() - 1, targetDate.getMonth(), 1)))))
    : normalize(goal.createdAt ?? day);
  const remainingCents = Math.max(goal.targetCents - goal.savedCents, 0);
  const fraction = goal.targetCents > 0 ? Math.min(goal.savedCents / goal.targetCents, 1) : 0;
  // Whole months until the date, counting this one; at least 1.
  let monthsLeft = null;
  if (targetDate) {
    let months = (targetDate.getFullYear() - day.getFullYear()) * 12 + targetDate.getMonth() - day.getMonth();
    if (months > 0 && targetDate.getDate() < day.getDate()) months -= 1;
    if (months < 0 && targetDate.getDate() > day.getDate()) months += 1;
    monthsLeft = Math.max(months + 1, 1);
  }
  let monthlyNeededCents;
  if (monthsLeft == null || remainingCents <= 0) monthlyNeededCents = remainingCents > 0 ? null : 0;
  else monthlyNeededCents = Math.floor((remainingCents + monthsLeft - 1) / monthsLeft);
  let expectedByNowCents = null;
  if (targetDate && targetDate > startDate) {
    const total = targetDate - startDate;
    const elapsed = Math.min(Math.max(day - startDate, 0), total);
    expectedByNowCents = round((goal.targetCents * elapsed) / total);
  }
  let status;
  let behindCents = 0;
  if (goal.savedCents >= goal.targetCents && goal.targetCents > 0) status = "funded";
  else if (!targetDate) status = "noDate";
  else if (targetDate < day) status = "pastDue";
  else if (expectedByNowCents == null) status = "onTrack";
  else {
    // Within 5% of the target counts as on track.
    const shortfall = expectedByNowCents - goal.savedCents;
    if (shortfall > Math.max(Math.trunc(goal.targetCents / 20), 100)) { status = "behind"; behindCents = shortfall; } else status = "onTrack";
  }
  return { remainingCents, fraction, monthsLeft, monthlyNeededCents, expectedByNowCents, status, behindCents };
}

// MARK: Budget (BudgetReport)

/// Budget versus actual for every category over a period. Actual is money spent (expenses) or
/// received (income), as a positive number.
export function budgetReport(model, periodKey, includePending) {
  const interval = periodInterval(periodKey);
  const months = monthsIn(interval);
  const totals = new Map();
  for (const row of activityRows(model, interval, includePending)) {
    if (!row.category || row.isTransfer || !(includePending || row.isCleared)) continue;
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.amountCents);
  }
  const categories = [...model.categories].sort((a, b) => compareNames(a.group, b.group) || compareNames(a.name, b.name));
  const expenses = [];
  const income = [];
  for (const category of categories) {
    if (category.excludeFromBudget || category.kind === "other") continue;
    const budgetCents = months.reduce((s, m) => s + (category.budgetAmounts.get(m) ?? category.monthlyBudgetCents), 0);
    const signed = totals.get(category) ?? 0;
    const actualCents = category.kind === "income" ? signed : -signed;
    const line = {
      category, budgetCents, actualCents,
      remainingCents: budgetCents - actualCents,
      progress: budgetCents > 0 ? actualCents / budgetCents : (actualCents > 0 ? 1 : 0),
      hasActivity: actualCents !== 0 || budgetCents !== 0,
    };
    (category.kind === "income" ? income : expenses).push(line);
  }
  const sum = (lines, key) => lines.reduce((s, l) => s + l[key], 0);
  return {
    interval, expenses, income,
    expenseBudget: sum(expenses, "budgetCents"), expenseActual: sum(expenses, "actualCents"),
    incomeBudget: sum(income, "budgetCents"), incomeActual: sum(income, "actualCents"),
  };
}

// MARK: One category's months (CategoryHistory)

/// A category's last 12 months against its budget, and the totals to compare them with. Spending
/// or income shows positive, and pending transactions count too, like in the app.
export function categoryHistory(model, category) {
  const thisMonth = startOfMonth(today());
  const totals = new Map();
  const add = (date, cents) => totals.set(monthKey(date), (totals.get(monthKey(date)) ?? 0) + cents);
  const sign = category.kind === "income" ? 1 : -1;
  for (const t of model.transactions) {
    if (t.category === category) add(t.date, t.amountCents * sign);
    for (const part of t.splits) if (part.category === category) add(t.date, part.amountCents * sign);
  }
  const on = (date) => totals.get(monthKey(date)) ?? 0;
  const sum = (first) => Array.from({ length: 12 }, (_, i) => on(addMonths(first, i))).reduce((a, b) => a + b, 0);
  const last12TotalCents = sum(addMonths(thisMonth, -12));
  const lastYearTotalCents = sum(new Date(thisMonth.getFullYear() - 1, 0, 1));
  return {
    months: Array.from({ length: 12 }, (_, i) => {
      const date = addMonths(thisMonth, i - 11);
      return { date, cents: on(date), budgetCents: category.budgetAmounts.get(monthKey(date)) ?? category.monthlyBudgetCents };
    }),
    lastMonthCents: on(addMonths(thisMonth, -1)),
    last12TotalCents, averageLast12Cents: Math.trunc(last12TotalCents / 12) || 0,
    lastYearTotalCents, averageLastYearCents: Math.trunc(lastYearTotalCents / 12) || 0,
  };
}

// MARK: Business expense (BusinessExpenseReport)

/// The setting for a year, or the most recent earlier year's as a starting point.
export function businessSetting(model, year) {
  return model.businessSettings.find((s) => s.year === year)
    ?? model.businessSettings.filter((s) => s.year < year).sort((a, b) => b.year - a.year)[0] ?? null;
}

/// A home-office share of household bills plus business expenses and income, month by month.
export function businessReport(model, year) {
  const setting = businessSetting(model, year);
  const payees = setting?.payees ?? [];
  const percent = setting?.homeOfficePercent ?? 0;
  const lowerPayees = new Map([...payees].reverse().map((p) => [p.toLowerCase(), p]));
  const start = new Date(year, 0, 1);
  const months = Array.from({ length: 12 }, (_, i) => ({ date: new Date(year, i, 1), bills: new Map(), businessExpenseCents: 0, businessIncomeCents: 0 }));
  for (const row of activityRows(model, { start, end: new Date(year + 1, 0, 1) }, false)) {
    const month = months[row.date.getMonth()];
    const payee = lowerPayees.get(row.payee.toLowerCase());
    if (payee && row.amountCents < 0) month.bills.set(payee, (month.bills.get(payee) ?? 0) - row.amountCents);
    if (row.categoryName === "Business::Expense") month.businessExpenseCents -= row.amountCents;
    if (row.categoryName === "Business::Income") month.businessIncomeCents += row.amountCents;
  }
  let running = 0;
  for (const month of months) {
    month.billsTotalCents = [...month.bills.values()].reduce((s, c) => s + c, 0);
    month.homeOfficeCents = round(month.billsTotalCents * percent);
    month.totalExpensesCents = month.homeOfficeCents + month.businessExpenseCents;
    month.netCents = month.businessIncomeCents - month.totalExpensesCents;
    running += month.netCents;
    month.runningTotalCents = running;
  }
  const sum = (key) => months.reduce((s, m) => s + m[key], 0);
  const businessIncomeCents = sum("businessIncomeCents");
  const totalExpensesCents = sum("totalExpensesCents");
  return {
    year, payees, homeOfficePercent: percent, months,
    billsTotalCents: sum("billsTotalCents"), homeOfficeCents: sum("homeOfficeCents"),
    businessExpenseCents: sum("businessExpenseCents"), totalExpensesCents, businessIncomeCents,
    netCents: businessIncomeCents - totalExpensesCents,
  };
}

/// The report as CSV, like the app's export.
export function businessCSV(report) {
  const escape = (v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const amountText = (cents) => (cents / 100).toFixed(2);
  const lines = [["Month", ...report.payees, "Bills Total", "Home Office %", "Home Office", "Business::Expense", "Total Expenses", "Business::Income", "Monthly Total", "Running Total"]];
  for (const m of report.months) {
    lines.push([
      m.date.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      ...report.payees.map((p) => amountText(m.bills.get(p) ?? 0)),
      amountText(m.billsTotalCents), `${(report.homeOfficePercent * 100).toFixed(4)}%`, amountText(m.homeOfficeCents),
      amountText(m.businessExpenseCents), amountText(m.totalExpensesCents), amountText(m.businessIncomeCents),
      amountText(m.netCents), amountText(m.runningTotalCents),
    ]);
  }
  lines.push([
    `Total ${report.year}`, ...report.payees.map((p) => amountText(report.months.reduce((s, m) => s + (m.bills.get(p) ?? 0), 0))),
    amountText(report.billsTotalCents), "", amountText(report.homeOfficeCents), amountText(report.businessExpenseCents),
    amountText(report.totalExpensesCents), amountText(report.businessIncomeCents), amountText(report.netCents), "",
  ]);
  return lines.map((cells) => cells.map(escape).join(",")).join("\n") + "\n";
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

// MARK: Export (TransactionExporter)

const whoTitles = { joint: "Joint", jay: "Jay", dara: "Dara" };
const csvCell = (value) => (/[,"\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/// Every transaction in the sheet's column layout, newest first.
export function transactionsCSV(model) {
  const dollars = (cents) => (cents / 100).toFixed(2);
  const lines = ["Date,Account,Type,Check No.,Who,To/From,Notes,Category,Amount,Cleared"];
  for (const t of [...model.transactions].sort((a, b) => b.date - a.date)) {
    lines.push([
      `${t.date.getMonth() + 1}/${t.date.getDate()}/${t.date.getFullYear()}`, t.account.name, transactionTypes[t.type] ?? "", t.checkNumber,
      whoTitles[t.who] ?? "", t.payee, t.notes,
      t.splits.length ? t.splits.map((s) => `${s.category?.fullName ?? "Uncategorized"} ${dollars(s.amountCents)}`).join("; ") : t.category?.fullName ?? "",
      dollars(t.amountCents), t.isCleared ? "X" : "",
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}
