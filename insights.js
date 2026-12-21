// Insights, like the app's: where money went and came from for a period, with the same filters
// (period, accounts, category groups, vendor, transfers, pending). Cash flow, spending by group,
// change from the period before, top vendors and categories, income, and the detail tables.

import { el, amount, money, icon, badge, colors, percent, selectChip, toggleChip, multiSelectChip, formatDate } from "./ui.js";
import { insightsReport, reportPeriods, categoryGroups } from "./calc.js";

/// The app's chart hues in a fixed order; "Other" is always gray.
const chartSeries = ["var(--blue)", "var(--green)", "var(--orange)", "var(--purple)", "var(--pink)", "var(--teal)", "var(--yellow)", "var(--indigo)"];

export function insightsPage({ model, view, setView, prefs, setPref }) {
  const filter = {
    period: view.period ?? "thisMonth",
    accounts: view.accounts ?? new Set(),
    groups: view.groups ?? new Set(),
    vendor: view.vendor ?? "",
    includeTransfers: view.includeTransfers ?? false,
    includePending: prefs.insightsIncludesPending ?? false,
  };
  const report = insightsReport(model, filter);
  const period = reportPeriods.find((p) => p.key === filter.period);

  const vendor = el("input", { type: "search", id: "insights-vendor", placeholder: "Vendor", value: filter.vendor, "aria-label": "Vendor" });
  vendor.addEventListener("input", () => setView({ vendor: vendor.value }, { keepFocus: "insights-vendor", keepScroll: true }));

  const page = el("div", { className: "report" },
    el("div", { className: "toolbar" },
      selectChip("Period", reportPeriods.map((p) => ({ value: p.key, title: p.title })), filter.period, (value) => setView({ period: value }, { keepScroll: true })),
      multiSelectChip({
        allTitle: "All Accounts", noun: "accounts", selected: filter.accounts,
        options: model.registerAccounts.map((a) => ({ id: a.id, name: a.title })),
        onChange: (accounts) => setView({ accounts }, { keepScroll: true }),
      }),
      multiSelectChip({
        allTitle: "All Categories", noun: "categories", selected: filter.groups,
        options: categoryGroups(model).map((g) => ({ id: g, name: g })),
        onChange: (groups) => setView({ groups }, { keepScroll: true }),
      }),
      toggleChip("Transfers", filter.includeTransfers, (on) => setView({ includeTransfers: on }, { keepScroll: true })),
      toggleChip("Include Pending", filter.includePending, (on) => setPref("insightsIncludesPending", on)),
      el("label", { className: "search compact" }, icon("search"), vendor)),
    el("p", { className: "muted" }, summaryText(model, filter, report)),
    cashFlowCard(report),
    el("div", { className: "card-row two" },
      donutCard("Spending by Group", report.spendingByGroup),
      changeCard(report, period.comparison)),
    el("div", { className: "card-row three" },
      rankedCard("Top 10 Vendors", "bag", colors.accent, report.topVendors),
      rankedCard("Top 10 Categories", "tag", colors.accent, report.topCategories),
      report.incomeByCategory.length ? rankedCard("Income", "savings", "var(--green)", report.incomeByCategory) : null),
    el("div", { className: `card-row ${report.credits.length ? "two" : ""}` },
      tableCard("Cash Out", report.debits, view, setView),
      report.credits.length ? tableCard("Cash In", report.credits, view, setView) : null));
  return page;
}

function summaryText(model, filter, report) {
  const list = (names) => new Intl.ListFormat("en-US", { type: "conjunction" }).format(names);
  const names = model.accounts.filter((a) => filter.accounts.has(a.id)).map((a) => a.title);
  const account = names.length ? list(names) : "all accounts";
  const group = filter.groups.size ? list([...filter.groups].sort()) : "all categories";
  const vendor = filter.vendor ? `vendors matching “${filter.vendor}”` : "all vendors";
  const end = new Date(report.interval.end - 1000);
  const long = { month: "long", day: "numeric", year: "numeric" };
  return `${filter.includePending ? "Cleared and pending" : "Cleared only"}: ${account}, ${vendor}, ${group} from ${formatDate(report.interval.start, long)} to ${formatDate(end, long)}.`;
}

function insightCard(title, iconName, color, ...content) {
  return el("section", { className: "card", style: `--tint: ${color}` },
    el("header", { className: "card-header" }, badge(iconName, color), el("h3", {}, title)), ...content);
}

function cashFlowCard(report) {
  const tile = (label, cents) => el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), amount(cents, "stat-value"));
  return insightCard("Cash Flow", "transfer", "var(--green)",
    el("div", { className: "stats" }, tile("Cash Out", -report.cashOutCents), tile("Cash In", report.cashInCents), tile("Net", report.netCents)));
}

/// Donut of the largest groups; anything past the top seven folds into "Other".
function donutCard(title, totals) {
  if (!totals.length) return insightCard(title, "chart", colors.insights, el("p", { className: "muted" }, "No spending in this period."));
  let slices = totals;
  if (totals.length > 8) {
    slices = [...totals.slice(0, 7), { name: "Other", cents: totals.slice(7).reduce((s, t) => s + t.cents, 0) }];
  }
  const sliceColors = slices.map((s, i) => (s.name === "Other" ? "var(--gray)" : chartSeries[i % chartSeries.length]));
  const total = totals.reduce((s, t) => s + t.cents, 0);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "-110 -110 220 220");
  svg.setAttribute("class", "donut");
  const center = el("div", { className: "donut-center" });
  const showCenter = (slice) => center.replaceChildren(...[
    el("span", { className: "caption" }, slice?.name ?? "Total"),
    el("strong", {}, money(slice?.cents ?? total)),
    slice && total > 0 ? el("span", { className: "caption" }, percent(slice.cents / total)) : null,
  ].filter(Boolean));
  showCenter(null);
  const paths = [];
  let angle = -Math.PI / 2;
  const outer = 100;
  const inner = 60;
  // A small gap between slices, like the app's angular inset.
  const gap = slices.length > 1 ? 0.025 : 0;
  slices.forEach((slice, i) => {
    const sweep = (slice.cents / total) * Math.PI * 2;
    const a0 = angle + gap / 2;
    const a1 = angle + sweep - gap / 2;
    angle += sweep;
    if (a1 <= a0) return;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const point = (r, a) => `${(r * Math.cos(a)).toFixed(3)},${(r * Math.sin(a)).toFixed(3)}`;
    const d = sweep >= Math.PI * 2 - 0.001
      ? `M${point(outer, 0)} A${outer},${outer} 0 1 1 ${point(outer, Math.PI)} A${outer},${outer} 0 1 1 ${point(outer, 0)} M${point(inner, 0)} A${inner},${inner} 0 1 0 ${point(inner, Math.PI)} A${inner},${inner} 0 1 0 ${point(inner, 0)} Z`
      : `M${point(outer, a0)} A${outer},${outer} 0 ${large} 1 ${point(outer, a1)} L${point(inner, a1)} A${inner},${inner} 0 ${large} 0 ${point(inner, a0)} Z`;
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill-rule", "evenodd");
    path.style.fill = sliceColors[i];
    path.setAttribute("tabindex", "0");
    path.setAttribute("aria-label", `${slice.name}: ${money(slice.cents)}`);
    const highlight = (on) => {
      for (const p of paths) p.style.opacity = on && p !== path ? "0.4" : "1";
      showCenter(on ? slice : null);
    };
    path.addEventListener("pointerenter", () => highlight(true));
    path.addEventListener("pointerleave", () => highlight(false));
    path.addEventListener("focus", () => highlight(true));
    path.addEventListener("blur", () => highlight(false));
    paths.push(path);
    svg.append(path);
  });
  return insightCard(title, "chart", colors.insights,
    el("div", { className: "donut-wrap", role: "img", "aria-label": `${title} chart` }, svg, center),
    el("div", { className: "chart-legend caption" }, slices.map((slice, i) =>
      el("span", { className: "legend-item" }, el("i", { className: "legend-dot", style: `background: ${sliceColors[i]}` }), slice.name))));
}

function changeCard(report, comparison) {
  const total = report.changes.reduce((s, c) => s + c.deltaCents, 0);
  // Spending up is red; down is green.
  const delta = (cents) => cents === 0
    ? el("span", { className: "muted" }, "No change")
    : el("span", { className: cents > 0 ? "negative" : "positive" }, `${cents > 0 ? "↗" : "↘"} ${money(Math.abs(cents))}`);
  return insightCard("Change by Group", "transfer", colors.insights,
    el("p", { className: "caption" }, comparison),
    el("div", { className: "change-list" }, report.changes.map((c) => el("div", { className: "labeled-row" }, el("span", {}, c.group), delta(c.deltaCents)))),
    el("div", { className: "labeled-row total" }, el("strong", {}, "Total Spending"),
      el("span", { className: total > 0 ? "negative" : "positive" }, `${total > 0 ? "Up" : "Down"} ${money(Math.abs(total))}`)));
}

/// Ranked list with proportional bars.
function rankedCard(title, iconName, color, totals) {
  const largest = totals[0]?.cents || 1;
  return insightCard(title, iconName, color,
    totals.length === 0 ? el("p", { className: "muted" }, "Nothing in this period.") : null,
    totals.slice(0, 10).map((t) => el("div", { className: "ranked" },
      el("div", { className: "labeled-row" }, el("span", { className: "truncate" }, t.name), el("span", { className: "amount" }, money(t.cents))),
      el("div", { className: "rank-bar" }, el("span", { style: `width: ${(t.cents / largest) * 100}%` })))));
}

/// Every vendor and category combination in the period, like the sheet's detail table.
function tableCard(title, lines, view, setView) {
  const key = `expanded${title.replace(" ", "")}`;
  const expanded = view[key] ?? false;
  const shown = expanded ? lines : lines.slice(0, 12);
  return el("section", { className: "card", style: `--tint: ${colors.allTransactions}` },
    el("header", { className: "card-header" }, badge("list", colors.allTransactions), el("h3", {}, title),
      lines.length > 12 ? el("button", { type: "button", className: "link", onClick: () => setView({ [key]: !expanded }, { keepScroll: true }) },
        expanded ? "Show Less" : `Show All ${lines.length}`) : null),
    el("table", { className: "detail-table" },
      el("thead", {}, el("tr", {}, el("th", {}, "To/From"), el("th", {}, "Category"), el("th", { className: "number" }, "Total"))),
      el("tbody", {}, shown.map((line) => el("tr", {},
        el("td", {}, line.count > 1 ? `${line.vendor} (${line.count})` : line.vendor),
        el("td", { className: "muted" }, line.category),
        el("td", { className: "number" }, money(line.cents)))))));
}
