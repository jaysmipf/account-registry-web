// Balance Forecast, like the app's: today's balance and the lowest point ahead for each account,
// then the week-by-week calendar on wide screens, or the chart and each day's activity on narrow
// ones. From the start of last week through 4, 6, 8, or 13 weeks ahead.

import { el, amount, money, compactMoney, badge, colors, kindIcons, formatDate, changeText, statusIcon } from "./ui.js";
import { buildForecast, lowestBalance, balanceOn, forecastRange, isZeroBalanceCard } from "./calc.js";
import { prettyName } from "./records.js";
import { startOfDay, today, sameDay } from "./dates.js";

const scopes = [
  { key: "checking", title: "Checking" },
  { key: "savings", title: "Savings" },
  { key: "credit", title: "Credit Cards" },
];

/// Chart series colors in a fixed order (the app's chart palette), so an account keeps its color.
const seriesColors = ["var(--blue)", "var(--green)", "var(--orange)", "var(--purple)", "var(--red)", "var(--teal)", "var(--yellow)", "var(--indigo)"];

export function forecastPage({ model, prefs, setPref }) {
  const scope = prefs.forecastScope ?? "checking";
  const weeks = prefs.forecastWeeks ?? 6;
  const accounts = model.registerAccounts.filter((a) => a.kind === scope && !(prefs.hideZeroCards && isZeroBalanceCard(model, a)));

  const page = el("div", { className: "forecast" });
  page.append(el("div", { className: "toolbar" },
    el("div", { className: "segmented", role: "group", "aria-label": "Accounts" }, scopes.map((s) =>
      el("button", { type: "button", className: s.key === scope ? "selected" : "", "aria-pressed": String(s.key === scope), onClick: () => setPref("forecastScope", s.key) }, s.title))),
    el("label", { className: "select" }, el("span", { className: "visually-hidden" }, "Range"),
      el("select", { onChange: (e) => setPref("forecastWeeks", Number(e.target.value)) },
        [4, 6, 8, 13].map((w) => el("option", { value: w, selected: w === weeks }, `${w} Weeks Ahead`)))),
    scope === "credit" ? el("label", { className: "check" },
      el("input", { type: "checkbox", checked: prefs.hideZeroCards, onChange: (e) => setPref("hideZeroCards", e.target.checked) }), "Hide $0 Cards") : null));

  if (accounts.length === 0) {
    page.append(el("section", { className: "card empty" }, `No ${scopes.find((s) => s.key === scope).title} Accounts`));
    return page;
  }
  const { start, end } = forecastRange(weeks);
  const forecast = buildForecast(model, accounts, start, end);

  page.append(summaryCards(forecast));
  // Both layouts are built; the screen's width picks one, like the app's roomy layout.
  page.append(el("div", { className: "wide-only" }, calendar(forecast), legend(scope !== "credit")));
  page.append(el("div", { className: "narrow-layout" },
    el("section", { className: "card chart-card" }, forecastChart(forecast)),
    dayList(forecast)));
  return page;
}

function summaryCards(forecast) {
  const day = today();
  return el("div", { className: "forecast-summary" }, forecast.accounts.map((account) => {
    const low = lowestBalance(forecast, account, day);
    const color = colors[groupOf(account)];
    return el("div", { className: "card forecast-account", style: `--tint: ${color}` },
      el("div", { className: "tile-title" }, badge(kindIcons[account.kind], color, 22), el("strong", { className: "truncate" }, account.title)),
      el("div", { className: "labeled" }, el("span", {}, "Today"), amount(balanceOn(forecast, account, day) ?? 0)),
      low ? el("div", { className: "labeled" },
        // For a card, the lowest balance is the most owed; negative is normal.
        el("span", {}, `${account.kind === "credit" ? "Most Owed" : "Lowest"} · ${formatDate(low.date, { month: "short", day: "numeric" })}`),
        amount(low.balanceCents)) : null,
      low && low.balanceCents < 0 && account.accountClass === "asset"
        ? el("div", { className: "goes-negative" }, "⚠︎ Goes negative") : null);
  }));
}

// MARK: Calendar

function calendar(forecast) {
  const weeks = [];
  for (let i = 0; i < forecast.days.length; i += 7) weeks.push(forecast.days.slice(i, i + 7));
  return el("div", { className: "forecast-weeks" }, weeks.map((week) => weekCard(week, forecast.accounts)));
}

function weekCard(week, accounts) {
  const first = week[0].date;
  const last = week.at(-1).date;
  const sameMonth = first.getMonth() === last.getMonth();
  const title = `${formatDate(first, { month: "short", day: "numeric" })} – ${sameMonth ? last.getDate() : formatDate(last, { month: "short", day: "numeric" })}`;
  const now = new Date();
  const grid = el("div", { className: "week-grid", role: "table", "aria-label": `Week of ${title}` });
  grid.append(el("div", { className: "week-title", role: "columnheader" }, title));
  for (const day of week) {
    const isToday = sameDay(day.date, now);
    grid.append(el("div", { className: `day-header ${isToday ? "today" : ""}`, role: "columnheader" },
      el("span", {}, formatDate(day.date, { weekday: "short", month: "numeric", day: "numeric" })),
      day.totalChange ? el("span", { className: "day-change" }, money(day.totalChange)) : null));
  }
  for (const account of accounts) {
    grid.append(el("div", { className: "account-cell", role: "rowheader" },
      badge(kindIcons[account.kind], colors[groupOf(account)], 20), el("span", {}, account.title)));
    for (const day of week) grid.append(dayCell(day, account));
  }
  return grid;
}

function dayCell(day, account) {
  const balance = day.balances.get(account) ?? 0;
  const change = day.changes.get(account) ?? 0;
  const entries = day.entries.filter((e) => e.account === account);
  const isFuture = day.date > startOfDay(new Date());
  // Cards and loans are always below zero, so only cash accounts get the overdrawn color.
  let tone = "";
  if (account.accountClass === "asset" && balance < 0) tone = "below";
  else if (isFuture && entries.some((e) => e.status === "estimated")) tone = "estimated";
  const label = `${formatDate(day.date, { month: "short", day: "numeric" })}, ${account.title}, balance ${money(balance)}`;
  return el("button", {
    type: "button", className: `day-cell ${tone}`, role: "cell", "aria-label": label, disabled: entries.length === 0,
    onClick: (event) => showEntries(event.currentTarget, entries),
  },
    // Items that net to $0 (like an unused card's $0 payment) still show, so a tinted cell says why.
    el("span", { className: "cell-change" }, change !== 0 ? changeText(change) : entries.length ? `↔ ${money(0)}` : " "),
    el("span", { className: `cell-balance ${balance < 0 ? "negative" : ""}` }, money(balance)));
}

/// The transactions behind one day's change, in a popover beside the cell.
function showEntries(cell, entries) {
  let popover = document.getElementById("entries-popover");
  if (!popover) {
    popover = el("div", { id: "entries-popover", className: "entries-popover", popover: "auto" });
    document.body.append(popover);
  }
  popover.replaceChildren(entryList(entries));
  popover.showPopover();
  const rect = cell.getBoundingClientRect();
  const width = popover.offsetWidth;
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 8);
  const below = rect.bottom + 6 + popover.offsetHeight < window.innerHeight;
  popover.style.left = `${left}px`;
  popover.style.top = `${below ? rect.bottom + 6 : rect.top - popover.offsetHeight - 6}px`;
}

function entryList(entries) {
  return el("div", { className: "entry-list" }, entries.map((entry) =>
    el("div", { className: "entry-row" }, statusIcon(entry.status), el("span", { className: "entry-payee" }, prettyName(entry.payee)), amount(entry.amountCents))));
}

function legend(showsOverdraft) {
  const swatch = (className, label) => el("span", { className: "legend-item" }, el("i", { className: `swatch ${className}` }), label);
  return el("div", { className: "forecast-legend caption" },
    swatch("today", "Today"),
    showsOverdraft ? swatch("below", "Below $0") : null,
    swatch("estimated", "Includes estimated recurring item"),
    swatch("normal", "Normal"));
}

// MARK: Narrow layout: chart and day list

function forecastChart(forecast) {
  const box = el("div", { className: "forecast-chart", role: "img", "aria-label": "Projected balances" });
  const tooltip = el("div", { className: "chart-tooltip", hidden: true });
  const legendRow = el("div", { className: "chart-legend caption" }, forecast.accounts.map((account, i) =>
    el("span", { className: "legend-item" }, el("i", { className: "legend-dot", style: `background: ${seriesColors[i % seriesColors.length]}` }), account.title)));
  const plot = el("div", { className: "chart-plot" }, tooltip);
  box.append(plot, legendRow);
  const days = forecast.days;
  const draw = () => {
    plot.querySelector("svg")?.remove();
    const width = plot.clientWidth || 600;
    const height = 220;
    const pad = { left: 8, right: 62, top: 10, bottom: 24 };
    const values = days.flatMap((d) => [...d.balances.values()]);
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (min === max) max = min + 100_00;
    const step = niceStep((max - min) / 3);
    min = Math.floor(min / step) * step;
    max = Math.ceil(max / step) * step;
    const x = (i) => pad.left + (i / Math.max(1, days.length - 1)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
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
    for (let v = min; v <= max + 1; v += step) {
      add("line", { x1: pad.left, x2: width - pad.right, y1: y(v), y2: y(v), class: v === 0 ? "zero" : "grid" });
      add("text", { x: width - pad.right + 8, y: y(v) + 4, class: "axis" }, compactMoney(v));
    }
    days.forEach((d, i) => {
      if (i % 14 !== 0) return;
      add("line", { x1: x(i), x2: x(i), y1: pad.top, y2: height - pad.bottom, class: "grid dashed" });
      add("text", { x: x(i) + 3, y: height - 6, class: "axis" }, formatDate(d.date, { month: "short", day: "numeric" }));
    });
    const todayIndex = days.findIndex((d) => sameDay(d.date, new Date()));
    if (todayIndex >= 0) add("line", { x1: x(todayIndex), x2: x(todayIndex), y1: pad.top, y2: height - pad.bottom, class: "today-rule" });
    forecast.accounts.forEach((account, a) => {
      // Steps: each day's balance holds until the next day's change.
      let d = "";
      days.forEach((day, i) => {
        const yy = y(day.balances.get(account) ?? 0);
        d += i === 0 ? `M${x(0)},${yy}` : ` H${x(i)} V${yy}`;
      });
      add("path", { d, class: "series", style: `stroke: ${seriesColors[a % seriesColors.length]}` });
    });
    const cross = add("line", { y1: pad.top, y2: height - pad.bottom, class: "crosshair", visibility: "hidden" });
    const hit = add("rect", { x: 0, y: 0, width: width - pad.right, height, fill: "transparent" });
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const index = Math.max(0, Math.min(days.length - 1, Math.round(((event.clientX - rect.left - pad.left) / (width - pad.left - pad.right)) * (days.length - 1))));
      const day = days[index];
      cross.setAttribute("x1", x(index)); cross.setAttribute("x2", x(index)); cross.setAttribute("visibility", "visible");
      tooltip.replaceChildren(el("strong", {}, formatDate(day.date, { month: "short", day: "numeric" })),
        ...forecast.accounts.map((account) => el("span", {}, `${account.title}: ${money(day.balances.get(account) ?? 0)}`)));
      tooltip.hidden = false;
      // Inside the chart, at the top of the plot, so nothing above covers it.
      tooltip.style.left = `${Math.min(Math.max(x(index) - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth)}px`;
      tooltip.style.top = `${pad.top}px`;
    };
    const hide = () => { cross.setAttribute("visibility", "hidden"); tooltip.hidden = true; };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
    plot.prepend(svg);
  };
  new ResizeObserver(() => draw()).observe(plot);
  return box;
}

/// A round step for grid lines: 1, 2, 2.5, or 5 times a power of ten (in cents).
function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

function dayList(forecast) {
  const start = startOfDay(new Date());
  const showsNames = forecast.accounts.length > 1;
  const days = forecast.days.filter((d) => d.entries.length && d.date >= start);
  if (!days.length) return el("section", { className: "card empty" }, "Nothing coming up in this range.");
  return el("div", { className: "forecast-days" }, days.map((day) =>
    el("section", { className: "list-section" },
      el("div", { className: "list-header" }, el("h3", {}, formatDate(day.date, { weekday: "long", month: "short", day: "numeric" }))),
      el("div", { className: "list-card" }, forecast.accounts.flatMap((account) => {
        const entries = day.entries.filter((e) => e.account === account);
        if (!entries.length) return [];
        return [
          showsNames ? el("div", { className: "list-row account-heading" }, badge(kindIcons[account.kind], colors[groupOf(account)], 22), el("strong", {}, account.title)) : null,
          ...entries.map((entry) => el("div", { className: "list-row" }, statusIcon(entry.status), el("span", { className: "entry-payee" }, prettyName(entry.payee)), amount(entry.amountCents))),
          el("div", { className: "list-row ending", style: `--tint: ${colors[groupOf(account)]}` }, el("span", { className: "caption" }, "Ending Balance"), amount(day.balances.get(account) ?? 0, "strong")),
        ];
      })))));
}

const groupOf = (account) => ({ checking: "cash", savings: "cash", credit: "credit", investment: "investments" }[account.kind] ?? "loans");
