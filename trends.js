// Trends, like the app's: month-by-month spending for everything, one vendor, or one category
// group over the last 12, 24, or 36 months, with the average and a trend line, the highest and
// lowest months, and each month's change from the one before.

import { el, money, compactMoney, badge, percent, selectChip, toggleChip, formatDate } from "./ui.js";
import { spendingTrend, categoryGroups, payeeNames } from "./calc.js";

const modes = [{ key: "all", title: "All Spending" }, { key: "vendor", title: "Vendor" }, { key: "category", title: "Category" }];
const trendsColor = "var(--red)";

export function trendsPage({ model, view, setView, prefs, setPref }) {
  const mode = view.mode ?? "all";
  const vendor = view.vendor ?? "";
  const group = view.group ?? "";
  const months = view.months ?? 12;
  const includeTransfers = view.includeTransfers ?? false;
  const includePending = prefs.trendsIncludesPending ?? false;
  const subject = mode === "vendor" && vendor ? { kind: "vendor", name: vendor }
    : mode === "category" && group ? { kind: "group", name: group } : { kind: "all" };
  const title = subject.kind === "all" ? "All Spending" : subject.name;
  const trend = spendingTrend(model, { subject, months, includeTransfers, includePending });

  const toolbar = el("div", { className: "toolbar" },
    el("div", { className: "segmented", role: "group", "aria-label": "Show" }, modes.map((m) =>
      el("button", { type: "button", className: m.key === mode ? "selected" : "", "aria-pressed": String(m.key === mode), onClick: () => setView({ mode: m.key }, { keepScroll: true }) }, m.title))),
    mode === "category" ? selectChip("Category", [{ value: "", title: "Choose Category…" }, ...categoryGroups(model).map((g) => ({ value: g, title: g }))], group, (value) => setView({ group: value }, { keepScroll: true })) : null,
    selectChip("Range", [12, 24, 36].map((n) => ({ value: n, title: `Last ${n} Months` })), months, (value) => setView({ months: Number(value) }, { keepScroll: true })),
    toggleChip("Transfers", includeTransfers, (on) => setView({ includeTransfers: on }, { keepScroll: true })),
    toggleChip("Include Pending", includePending, (on) => setPref("trendsIncludesPending", on)));

  const page = el("div", { className: "report" }, toolbar);
  if (mode === "vendor") page.append(vendorField(model, vendor, setView));
  page.append(summaryCard(trend, title, includePending), monthsCard(trend));
  return page;
}

/// The vendor to chart, with suggestions from the payees used most. It applies when a
/// suggestion is chosen or Return is pressed, like the app's field.
function vendorField(model, vendor, setView) {
  const names = payeeNames(model).slice(0, 400);
  const known = new Set(names.map((n) => n.toLowerCase()));
  const list = el("datalist", { id: "payee-list" }, names.map((name) => el("option", { value: name })));
  const input = el("input", { type: "search", id: "trends-vendor", list: "payee-list", placeholder: "Type a vendor name", value: vendor, "aria-label": "Vendor" });
  const apply = () => { if (input.value.trim() !== vendor) setView({ vendor: input.value.trim() }, { keepScroll: true, keepFocus: "trends-vendor" }); };
  input.addEventListener("change", apply);
  // Choosing a suggestion fills in a whole payee name; chart it right away.
  input.addEventListener("input", () => { if (known.has(input.value.trim().toLowerCase())) apply(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") apply(); });
  return el("label", { className: "search vendor-field" }, badge("bag", "var(--gray)", 22), input, list);
}

function summaryCard(trend, title, includePending) {
  const short = (date) => formatDate(date, { month: "short", year: "2-digit" });
  const tile = (label, cents) => el("div", { className: "stat prominent" }, el("div", { className: "stat-label" }, label), el("div", { className: "stat-value amount" }, money(cents)));
  return el("section", { className: "card", style: `--tint: ${trendsColor}` },
    el("header", { className: "card-header" }, badge("barAxis", trendsColor), el("h3", {}, title)),
    el("p", { className: "caption strong-caption" }, includePending ? "Cleared + Pending" : "Cleared Only"),
    barChart(trend, `Monthly spending for ${title}, with average and trend lines`),
    el("div", { className: "stats" },
      tile("Average / Month", trend.averageCents),
      trend.maximum ? tile(`Highest · ${short(trend.maximum.date)}`, trend.maximum.cents) : null,
      trend.minimum ? tile(`Lowest · ${short(trend.minimum.date)}`, trend.minimum.cents) : null));
}

/// A bar per month, the average as a dashed line, and the trend line in orange. Months with a
/// `budgetCents` show that as the dashed line instead, and turn red when they're over it.
export function barChart(trend, label) {
  const hasBudget = trend.months[0]?.budgetCents != null;
  const box = el("div", { className: "bar-chart", role: "img", "aria-label": label });
  const tooltip = el("div", { className: "chart-tooltip", hidden: true });
  box.append(tooltip);
  const months = trend.months;
  const draw = () => {
    box.querySelector("svg")?.remove();
    const width = box.clientWidth || 600;
    const height = 260;
    const pad = { left: 8, right: 56, top: 12, bottom: 24 };
    const values = [...months.map((m) => m.cents), ...months.map((m) => m.budgetCents ?? 0), trend.trendLine?.start ?? 0, trend.trendLine?.end ?? 0];
    const step = niceStep(Math.max(...values, 100_00) / 3);
    const max = Math.ceil(Math.max(...values, 1) / step) * step;
    const plotWidth = width - pad.left - pad.right;
    const slot = plotWidth / months.length;
    const barWidth = Math.max(2, slot * 0.62);
    const x = (i) => pad.left + slot * i + slot / 2;
    const y = (v) => pad.top + (1 - Math.max(0, v) / max) * (height - pad.top - pad.bottom);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    const add = (tag, attrs, text) => {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      if (text != null) node.textContent = text;
      svg.append(node);
      return node;
    };
    for (let v = 0; v <= max + 1; v += step) {
      add("line", { x1: pad.left, x2: width - pad.right, y1: y(v), y2: y(v), class: "grid" });
      add("text", { x: width - pad.right + 8, y: y(v) + 4, class: "axis" }, compactMoney(v));
    }
    const labelEvery = months.length > 24 ? 6 : months.length > 12 ? 3 : 2;
    const bars = months.map((m, i) => {
      if ((months.length - 1 - i) % labelEvery === 0) {
        add("text", { x: x(i), y: height - 6, class: "axis", "text-anchor": "middle" }, formatDate(m.date, { month: "short" }));
      }
      const top = y(m.cents);
      const h = height - pad.bottom - top;
      // Rounded at the top, square at the baseline.
      const r = Math.min(4, barWidth / 2, h);
      const left = x(i) - barWidth / 2;
      return add("path", {
        class: hasBudget && m.cents > m.budgetCents ? "bar over" : "bar",
        d: h <= 0 ? "" : `M${left},${height - pad.bottom} V${top + r} Q${left},${top} ${left + r},${top} H${left + barWidth - r} Q${left + barWidth},${top} ${left + barWidth},${top + r} V${height - pad.bottom} Z`,
      });
    });
    if (hasBudget) {
      add("path", { class: "budget", d: months.map((m, i) => `${i ? "V" : `M${pad.left},`}${y(m.budgetCents)} H${pad.left + slot * (i + 1)}`).join(" ") });
    } else {
      add("line", { x1: pad.left, x2: width - pad.right, y1: y(trend.averageCents), y2: y(trend.averageCents), class: "average" });
    }
    if (trend.trendLine) {
      add("line", { x1: x(0), x2: x(months.length - 1), y1: y(trend.trendLine.start), y2: y(trend.trendLine.end), class: "trend" });
    }
    const hit = add("rect", { x: pad.left, y: 0, width: plotWidth, height, fill: "transparent" });
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const index = Math.max(0, Math.min(months.length - 1, Math.floor((event.clientX - rect.left - pad.left) / slot)));
      bars.forEach((bar, i) => bar.classList.toggle("dimmed", i !== index));
      const m = months[index];
      tooltip.replaceChildren(el("strong", {}, formatDate(m.date, { month: "long", year: "numeric" })), el("span", {}, money(m.cents)),
        hasBudget ? el("span", { className: "muted" }, `Budget ${money(m.budgetCents)}`) : "");
      tooltip.hidden = false;
      // Inside the chart, at the top of the plot, so nothing above covers it.
      tooltip.style.left = `${Math.min(Math.max(x(index) - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth)}px`;
      tooltip.style.top = `${pad.top}px`;
    };
    const hide = () => { bars.forEach((bar) => bar.classList.remove("dimmed")); tooltip.hidden = true; };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
    box.prepend(svg);
  };
  new ResizeObserver(() => draw()).observe(box);
  return box;
}

function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

/// Newest month first, with the change from the month before.
function monthsCard(trend) {
  const rows = trend.months.map((m, i) => ({ month: m, previous: i > 0 ? trend.months[i - 1] : null })).reverse();
  return el("section", { className: "card", style: `--tint: ${trendsColor}` },
    el("header", { className: "card-header" }, badge("calendar", trendsColor), el("h3", {}, "By Month")),
    el("div", { className: "month-grid" }, rows.map(({ month, previous }) =>
      el("div", { className: "month-row" },
        el("span", { className: "month-name" }, formatDate(month.date, { month: "long", year: "numeric" })),
        el("span", { className: "amount" }, money(month.cents)),
        el("span", { className: "month-change" }, previous ? changeBadge(month.cents, previous.cents) : null)))));
}

/// Spending up is red; down is green.
function changeBadge(current, previous) {
  if (previous === 0) return el("span", { className: "muted" }, "—");
  const change = (current - previous) / previous;
  return el("span", { className: change > 0 ? "negative" : change < 0 ? "positive" : "muted" },
    `${change >= 0 ? "↗" : "↘"} ${percent(Math.abs(change))}`);
}
