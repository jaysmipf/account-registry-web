// Recurring, like the app's: a summary card (monthly income and bills, what's due in the next
// 30 days, and a four-week strip of bill days), then Upcoming by week or All Items by type.
// Clicking an item opens its form, and its menu adds, skips, or pauses (planning.js).

import { el, amount, money, icon, badge, actionMenu, colors, categoryIcon, formatDate } from "./ui.js";
import { recurringOverview, countdownText, estimatedAmount, recurringName, lastScheduledDate } from "./calc.js";
import { frequencies } from "./records.js";
import { addDays, dayKey, startOfDay, today } from "./dates.js";

export function recurringPage({ model, view, setView, prefs, setPref, planning }) {
  const overview = recurringOverview(model);
  const mode = prefs.recurringMode ?? "upcoming";
  const query = (view.search ?? "").trim().toLowerCase();
  const page = el("div", { className: "recurring" });

  const newButton = el("button", { type: "button", id: "new-item", className: "small-button", onClick: () => planning.openRecurring() }, "New Recurring Item");
  if (model.recurring.length === 0) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, "No Recurring Items"),
      el("p", {}, "Add bills and paychecks that repeat, and the app adds each payment to your registers when it’s due."), newButton));
    return page;
  }
  if (overview.activeCount > 0 && !query) page.append(summaryCard(overview));

  const search = el("input", { type: "search", id: "recurring-search", placeholder: "Payee or account", value: view.search ?? "", "aria-label": "Search recurring items" });
  search.addEventListener("input", () => setView({ search: search.value }, { keepFocus: "recurring-search" }));
  page.append(el("div", { className: "toolbar" },
    el("label", { className: "search" }, icon("search"), search),
    el("div", { className: "segmented", role: "group", "aria-label": "Show" },
      [["upcoming", "Upcoming"], ["all", "All Items"]].map(([key, title]) =>
        el("button", { type: "button", className: key === mode ? "selected" : "", "aria-pressed": String(key === mode), onClick: () => setPref("recurringMode", key) }, title))),
    newButton));

  if (mode === "upcoming") {
    const matches = (item) => !query || item.name.toLowerCase().includes(query) || item.accountName.toLowerCase().includes(query);
    // Only an item's next payment can be added or skipped.
    const nextRows = new Set([...new Map([...overview.upcoming].reverse().map((row) => [row.recurringItem, row])).values()]);
    const weeks = overview.weeks.map((week) => ({ ...week, rows: week.items.filter(matches) })).filter((w) => w.rows.length);
    if (weeks.length === 0) {
      page.append(el("section", { className: "card empty" }, query ? "No upcoming items match." : "Nothing due in the next 30 days. Choose All Items to see every recurring item."));
    }
    for (const week of weeks) {
      const net = week.items.filter((i) => !i.isTransfer).reduce((s, i) => s + i.amountCents, 0);
      page.append(listSection(week.title, week.rows.length, net ? money(net) : null, week.rows.map((row) => upcomingRow(row, nextRows.has(row), planning))));
    }
  } else {
    const matches = (item) => !query || recurringName(item).toLowerCase().includes(query)
      || (item.account?.title.toLowerCase().includes(query) ?? false) || item.notes.toLowerCase().includes(query);
    const items = model.recurring.filter(matches).sort((a, b) => (a.nextDate ?? 0) - (b.nextDate ?? 0));
    const active = items.filter((i) => i.isActive);
    const collapsed = new Set(prefs.recurringCollapsed ?? []);
    const sections = [
      ["Income", active.filter((i) => !i.transferAccount && i.amountCents > 0), true],
      ["Bills & Subscriptions", active.filter((i) => !i.transferAccount && i.amountCents <= 0), true],
      ["Transfers & Card Payments", active.filter((i) => i.transferAccount), false],
      ["Paused or Ended", items.filter((i) => !i.isActive), false],
    ];
    for (const [title, list, counts] of sections) {
      if (!list.length) continue;
      const monthly = Math.trunc(list.reduce((s, i) => s + overview.monthly(i), 0));
      const isOpen = query || !collapsed.has(title);
      const toggle = () => {
        const next = new Set(collapsed);
        if (next.has(title)) next.delete(title); else next.add(title);
        setPref("recurringCollapsed", [...next]);
      };
      page.append(listSection(title, list.length, counts && monthly ? `${money(monthly)} / mo` : null,
        isOpen ? list.map((item) => itemRow(model, item, planning)) : [], { isOpen, toggle }));
    }
  }
  return page;
}

function summaryCard(overview) {
  const parts = [];
  if (overview.subscriptionCount > 0) {
    parts.push(`Subscriptions: ${money(-overview.subscriptionsPerMonth)}/mo across ${overview.subscriptionCount}`);
  }
  parts.push("Card payments and transfers between your accounts aren’t counted as bills.");
  return el("section", { className: "card", style: `--tint: ${colors.recurring}` },
    el("header", { className: "card-header" }, badge("repeat", colors.recurring), el("h3", {}, `${overview.activeCount} Active Items`)),
    el("div", { className: "recurring-summary" },
      el("div", { className: "stats" },
        stat("Income / Month", overview.incomePerMonth),
        stat("Bills / Month", overview.billsPerMonth),
        stat("Left Over / Month", overview.leftOverPerMonth),
        stat("Due Next 30 Days", overview.dueBillsCents, overview.dueBillsCount === 1 ? "1 bill" : `${overview.dueBillsCount} bills`)),
      billDaysStrip(overview.days)),
    el("p", { className: "caption" }, parts.join(" · ")));
}

function stat(label, cents, caption) {
  return el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), amount(cents, "stat-value"),
    caption ? el("div", { className: "caption" }, caption) : null);
}

/// Four weeks starting this week: a red dot under each day with a bill, green with income.
function billDaysStrip(days) {
  const day = today();
  const start = addDays(startOfDay(day), -day.getDay());
  const cells = [];
  for (let i = 0; i < 28; i++) {
    const date = addDays(start, i);
    const totals = days.get(dayKey(date));
    const isToday = dayKey(date) === dayKey(day);
    cells.push(el("div", { className: `strip-day ${isToday ? "today" : ""} ${date < startOfDay(day) ? "past" : ""}` },
      el("span", {}, date.getDate()),
      el("span", { className: "dots" },
        totals?.billsCents < 0 ? el("i", { className: "dot bill" }) : null,
        totals?.incomeCents > 0 ? el("i", { className: "dot income" }) : null)));
  }
  const billDays = [...days.values()].filter((t) => t.billsCents < 0).length;
  const incomeDays = [...days.values()].filter((t) => t.incomeCents > 0).length;
  return el("div", { className: "bill-strip", role: "img", "aria-label": `Next four weeks: bills on ${billDays} days, income on ${incomeDays} days` },
    ["S", "M", "T", "W", "T", "F", "S"].map((d) => el("span", { className: "strip-weekday" }, d)), cells);
}

function listSection(title, count, summary, rows, disclosure) {
  const header = el("div", { className: "list-header" },
    disclosure ? icon("chevron", `icon chevron ${disclosure.isOpen ? "open" : "closed"}`) : null,
    el("h3", {}, title), el("span", { className: "count" }, count.toLocaleString()),
    summary ? el("span", { className: "summary" }, summary) : null);
  return el("section", { className: "list-section" },
    disclosure ? el("button", { type: "button", className: "list-toggle", "aria-expanded": String(disclosure.isOpen), onClick: disclosure.toggle }, header) : header,
    rows.length ? el("div", { className: "list-card" }, rows) : null);
}

/// A row that opens an item's form, with a menu beside it.
const openingRow = ({ item, key, name, isDimmed, actions, planning }, ...content) => {
  const isSaving = planning.isSaving(item.id);
  return el("div", { className: `list-row manage-row ${isDimmed ? "inactive" : ""}` },
    el("button", { type: "button", id: `item-open-${key}`, className: "plain-button manage-open", "aria-haspopup": "dialog", disabled: isSaving, onClick: () => planning.openRecurring(item, `item-open-${key}`) }, content),
    actionMenu({ id: `item-menu-${key}`, label: `More for ${name}`, disabled: isSaving, actions }));
};
const pauseAction = (item, planning) => ({ title: item.isActive ? "Pause" : "Resume", onClick: () => planning.setActive(item, !item.isActive) });

function upcomingRow(item, isNext, planning) {
  const parts = [formatDate(item.date, { weekday: "short", month: "short", day: "numeric" })];
  if (item.accountName) parts.push(item.accountName);
  if (item.isInRegister) parts.push("Pending");
  if (item.isScheduledAmount) parts.push("Scheduled amount");
  const soon = item.daysUntil <= 3;
  const content = [
    categoryIcon(item.categoryGroup, { isTransfer: item.isTransfer, isIncome: item.amountCents > 0 }),
    el("div", { className: "item-text" },
      el("div", { className: "row-title" }, el("span", { className: "truncate" }, item.name), item.remind ? bell() : null),
      el("div", { className: "caption truncate" }, parts.join(" · "))),
    el("div", { className: "item-end" }, amount(item.amountCents),
      el("span", { className: `caption ${soon ? "soon" : ""}` }, countdownText(item.daysUntil)))];
  const source = item.recurringItem;
  // An ordinary pending transaction isn't from a recurring item.
  if (!source) return el("div", { className: "list-row" }, content);
  return openingRow({ item: source, key: `${source.id}-${dayKey(item.date)}`, name: item.name, planning, actions: [
    isNext && !item.isInRegister && { title: "Add Now", onClick: () => planning.addNow(source) },
    isNext && { title: "Skip This One", onClick: () => planning.skip(source) },
    pauseAction(source, planning),
  ] }, ...content);
}

function itemRow(model, item, planning) {
  const estimate = estimatedAmount(model, item);
  const parts = [frequencies[item.frequency]];
  if (item.nextDate && item.isActive) parts.push(`Next ${formatDate(item.nextDate, { month: "short", day: "numeric" })}`);
  if (item.account) parts.push(item.account.title);
  if (item.notes) parts.push(item.notes);
  if (item.endDate) parts.push(`Ends ${formatDate(item.endDate, { month: "short", day: "numeric", year: "numeric" })}`);
  const last = lastScheduledDate(item);
  if (last) parts.push(`Scheduled amounts through ${formatDate(last, { month: "short", year: "numeric" })}`);
  return openingRow({ item, key: item.id, name: recurringName(item), isDimmed: !item.isActive, planning, actions: [
    item.isActive && { title: "Add Next Occurrence Now", onClick: () => planning.addNow(item) },
    item.isActive && { title: "Skip Next Occurrence", onClick: () => planning.skip(item) },
    pauseAction(item, planning),
  ] },
    categoryIcon(item.category?.group, { isTransfer: item.transferAccount != null, isIncome: estimate > 0 }),
    el("div", { className: "item-text" },
      el("div", { className: "row-title" }, el("span", { className: "truncate" }, recurringName(item)), item.remind && item.isActive ? bell() : null),
      el("div", { className: "caption" }, parts.join(" · "))),
    el("div", { className: "item-end" }, amount(estimate),
      item.amountMode !== "fixed" ? el("span", { className: "caption" }, item.amountMode === "average" ? "Avg. of last 3" : "Most recent") : null));
}

const bell = () => el("span", { className: "bell", title: "Reminder on" }, icon("bell"), el("span", { className: "visually-hidden" }, "Reminder on"));
