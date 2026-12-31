// Budget, like the app's: budget versus actual by category for a period, cleared only or with
// pending, showing every category, those with a budget or activity, or only those over budget.
// Expense groups A to Z, then income. Clicking a category shows its last 12 months.

import { el, money, categoryIcon, selectChip, toggleChip, formatDate } from "./ui.js";
import { budgetReport, reportPeriods, compareGroups } from "./calc.js";

const filters = [
  { value: "all", title: "All Categories" },
  { value: "withActivity", title: "With Budget or Activity" },
  { value: "overBudget", title: "Over Budget" },
];

export function budgetPage({ model, prefs, setPref, openCategory }) {
  const period = reportPeriods.some((p) => p.key === prefs.budgetPeriod) ? prefs.budgetPeriod : "thisMonth";
  const filter = filters.some((f) => f.value === prefs.budgetFilter) ? prefs.budgetFilter : "withActivity";
  const includePending = prefs.budgetIncludesPending ?? false;
  const report = budgetReport(model, period, includePending);
  const include = (line) => {
    if (filter === "all") return !line.category.isHidden || line.actualCents !== 0;
    if (filter === "withActivity") return line.hasActivity;
    return line.actualCents > line.budgetCents;
  };

  const groups = new Map();
  for (const line of report.expenses.filter(include)) {
    const group = line.category.group;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(line);
  }
  const cards = [...groups.keys()].sort(compareGroups).map((name) => groupCard(name,
    groups.get(name).sort((a, b) => (a.category.name < b.category.name ? -1 : a.category.name > b.category.name ? 1 : 0)), false, openCategory));
  const income = report.income.filter(include);
  if (income.length) cards.push(groupCard("Income", income, true, openCategory));

  return el("div", { className: "report" },
    el("div", { className: "toolbar" },
      selectChip("Period", reportPeriods.map((p) => ({ value: p.key, title: p.title })), period, (value) => setPref("budgetPeriod", value)),
      selectChip("Show", filters, filter, (value) => setPref("budgetFilter", value)),
      toggleChip("Include Pending", includePending, (on) => setPref("budgetIncludesPending", on))),
    summaryCard(report, reportPeriods.find((p) => p.key === period).title, includePending),
    cards.length ? el("div", { className: "budget-columns" }, cards)
      : el("section", { className: "card empty" }, filter === "overBudget"
        ? el("div", {}, el("h3", {}, "Nothing Over Budget"), el("p", {}, `Every category is within its budget for ${reportPeriods.find((p) => p.key === period).title.toLowerCase()}.`))
        : "No categories to show."));
}

/// Totals for the period with a ring showing how much of the budget is used.
function summaryCard(report, title, includePending) {
  const progress = report.expenseBudget > 0 ? report.expenseActual / report.expenseBudget : 0;
  const left = report.expenseBudget - report.expenseActual;
  const end = new Date(report.interval.end - 1000);
  const short = { month: "short", day: "numeric", year: "numeric" };
  const stat = (label, value, warn) => el("div", {}, el("div", { className: "caption" }, label), el("strong", { className: `amount ${warn ? "negative" : ""}` }, value));
  return el("section", { className: "card" },
    el("div", { className: "budget-head" },
      gauge(progress),
      el("div", { className: "item-text" },
        el("h3", { className: "headline" }, title),
        el("span", { className: "caption" }, `${formatDate(report.interval.start, short)} – ${formatDate(end, short)}`),
        el("span", { className: "pill", style: "--pill: var(--accent)" }, includePending ? "Cleared + Pending" : "Cleared Only"))),
    el("div", { className: "budget-stats" },
      stat("Spent", money(report.expenseActual)),
      stat("Budget", money(report.expenseBudget)),
      stat(left >= 0 ? "Left" : "Over", money(Math.abs(left)), left < 0),
      stat("Income", money(report.incomeActual))));
}

/// The share of the budget spent, as a ring; red once over.
function gauge(progress) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 70 70");
  svg.setAttribute("class", "budget-gauge");
  const r = 30;
  const length = 2 * Math.PI * r;
  for (const [className, dash] of [["track", length], ["fill", Math.min(progress, 1) * length]]) {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", 35); circle.setAttribute("cy", 35); circle.setAttribute("r", r);
    circle.setAttribute("class", `${className} ${progress > 1 ? "over" : ""}`);
    circle.setAttribute("stroke-dasharray", `${dash} ${length}`);
    svg.append(circle);
  }
  return el("span", { className: "gauge-wrap", role: "img", "aria-label": `${Math.round(progress * 100)}% of budget spent` },
    svg, el("strong", {}, `${Math.round(progress * 100)}%`));
}

/// One category group: its header and totals, then a row per category.
function groupCard(name, lines, isIncome, openCategory) {
  const actual = lines.reduce((s, l) => s + l.actualCents, 0);
  const budget = lines.reduce((s, l) => s + l.budgetCents, 0);
  const icon = categoryIcon(isIncome ? "Income" : name);
  return el("section", { className: "card budget-group", style: `--tint: ${isIncome ? "var(--positive)" : icon.style.getPropertyValue("--icon-color")}` },
    el("header", { className: "card-header" }, icon, el("h3", {}, name),
      el("div", { className: "align-end" }, el("strong", { className: "amount" }, money(actual)), el("div", { className: "caption" }, `of ${money(budget)}`))),
    lines.map((line) => budgetRow(line, isIncome, openCategory)));
}

function budgetRow(line, isIncome, openCategory) {
  const title = line.category.name || line.category.fullName;
  const isOver = !isIncome && line.actualCents > line.budgetCents;
  let status;
  if (isIncome) status = line.remainingCents > 0 ? `${money(line.remainingCents)} to go` : `${money(-line.remainingCents)} above plan`;
  else if (line.budgetCents === 0) status = line.actualCents > 0 ? "No budget" : "";
  else status = line.remainingCents >= 0 ? `${money(line.remainingCents)} left` : `${money(-line.remainingCents)} over`;
  // Orange near the limit and red past it for spending; green for income.
  const tone = isIncome ? "income" : line.progress > 1 ? "over" : line.progress > 0.9 ? "near" : "";
  const width = line.progress > 0 ? `max(6px, ${Math.min(Math.max(line.progress, 0), 1) * 100}%)` : "0";
  return el("button", { type: "button", id: `budget-${line.category.id}`, className: "plain-button budget-row", onClick: () => openCategory(line.category) },
    el("div", { className: "labeled-row" }, el("span", {}, title),
      el("span", {}, el("strong", { className: "amount medium" }, money(line.actualCents)), el("span", { className: "muted amount" }, ` / ${money(line.budgetCents)}`))),
    el("div", { className: "budget-line" },
      el("div", { className: `budget-bar ${tone}` }, el("span", { style: `width: ${width}` })),
      el("span", { className: `caption budget-status ${isOver ? "over" : ""}` }, status)));
}
