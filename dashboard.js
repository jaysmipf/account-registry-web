// The Dashboard, like the app's: net worth, this month, account balances, heads up for low
// balances, upcoming recurring items, and upcoming events.

import { el, amount, money, compactMoney, badge, card, stat, colors, kindIcons, icon, formatDate } from "./ui.js";
import { netWorth, netWorthHistory, thisMonth, upcomingItems, countdownText, projectedLows, eventCountdowns, eventCountdownText, isZeroBalanceCard } from "./calc.js";
import { groups } from "./records.js";
import { today } from "./dates.js";

export function dashboardPage({ model, openAccount, openPage, prefs, setPref }) {
  const lows = projectedLows(model);
  const lowCard = lows.length ? lowBalanceCard(lows, openAccount, () => openPage("forecast")) : null;
  return el("div", { className: "dashboard" },
    netWorthCard(model),
    thisMonthCard(model, openPage),
    balancesCard(model, openAccount, prefs, setPref),
    el("div", { className: "dashboard-columns" },
      upcomingCard(model, () => openPage("recurring")),
      el("div", { className: "dashboard-stack" }, lowCard, eventsCard(model, () => openPage("events")))));
}

// MARK: Net worth

function netWorthCard(model) {
  const totals = netWorth(model);
  const points = netWorthHistory(model);
  const change = points.length > 1 ? points.at(-1).net - points.at(-2).net : null;
  return el("section", { className: "hero" },
    el("header", { className: "hero-header" },
      el("span", { className: "hero-icon" }, icon("trend")),
      el("h3", {}, "Net Worth"),
      change == null ? null : el("span", {
        className: "chip",
        title: "Since the end of last month",
        "aria-label": `${change >= 0 ? "Up" : "Down"} ${money(Math.abs(change))} since last month`,
      }, `${change >= 0 ? "↗" : "↘"} ${money(Math.abs(change), { whole: true })}`)),
    el("div", { className: "hero-value" }, money(totals.net)),
    el("div", { className: "hero-stats" },
      el("div", {}, el("div", { className: "hero-label" }, "Assets"), el("div", { className: "hero-number" }, money(totals.assets))),
      el("div", {}, el("div", { className: "hero-label" }, "Liabilities"), el("div", { className: "hero-number" }, money(totals.liabilities)))),
    points.length > 1 ? netWorthChart(points) : null);
}

/// Month-end net worth over the last 12 months: one white line and a soft fill, a crosshair and
/// tooltip on hover, and a few recessive grid lines.
function netWorthChart(points) {
  const box = el("div", { className: "hero-chart", role: "img", "aria-label": "Net worth over the last 12 months" });
  const tooltip = el("div", { className: "chart-tooltip", hidden: true });
  box.append(tooltip);
  const draw = () => {
    box.querySelector("svg")?.remove();
    const width = box.clientWidth || 600;
    const height = 150;
    const pad = { left: 52, right: 8, top: 10, bottom: 22 };
    const values = points.map((p) => p.net);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) { min -= 100_00; max += 100_00; }
    const span = max - min;
    min -= span * 0.08;
    max += span * 0.08;
    const x = (i) => pad.left + (i / (points.length - 1)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    const add = (tag, attrs) => {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
      return node;
    };
    for (let i = 0; i <= 2; i++) {
      const v = min + ((max - min) * i) / 2;
      add("line", { x1: pad.left, x2: width - pad.right, y1: y(v), y2: y(v), class: "grid" });
      add("text", { x: pad.left - 8, y: y(v) + 4, "text-anchor": "end", class: "axis" }).textContent = compactMoney(v);
    }
    points.forEach((p, i) => {
      if ((points.length - 1 - i) % 3 !== 0) return;
      add("text", { x: x(i), y: height - 4, "text-anchor": "middle", class: "axis" }).textContent =
        p.date.toLocaleDateString("en-US", { month: "short" });
    });
    const line = smoothPath(points.map((p, i) => [x(i), y(p.net)]));
    add("defs", {}).innerHTML = '<linearGradient id="nw-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>';
    add("path", { d: `${line} L${x(points.length - 1)},${height - pad.bottom} L${x(0)},${height - pad.bottom} Z`, fill: "url(#nw-fill)" });
    add("path", { d: line, class: "line" });
    const cross = add("line", { y1: pad.top, y2: height - pad.bottom, class: "crosshair", visibility: "hidden" });
    const dot = add("circle", { r: 5, class: "dot", visibility: "hidden" });
    const hit = add("rect", { x: 0, y: 0, width, height, fill: "transparent" });
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      let index = Math.round(((px - pad.left) / (width - pad.left - pad.right)) * (points.length - 1));
      index = Math.max(0, Math.min(points.length - 1, index));
      const p = points[index];
      cross.setAttribute("x1", x(index)); cross.setAttribute("x2", x(index));
      dot.setAttribute("cx", x(index)); dot.setAttribute("cy", y(p.net));
      cross.setAttribute("visibility", "visible"); dot.setAttribute("visibility", "visible");
      const label = index === points.length - 1 ? "Today" : p.date.toLocaleDateString("en-US", { month: "short", year: "numeric" });
      tooltip.replaceChildren(el("strong", {}, label), el("span", {}, money(p.net)));
      tooltip.hidden = false;
      const left = Math.min(Math.max(x(index) - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth);
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${Math.max(0, y(p.net) - tooltip.offsetHeight - 12)}px`;
    };
    const hide = () => {
      cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden");
      tooltip.hidden = true;
    };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
    box.prepend(svg);
  };
  new ResizeObserver(() => draw()).observe(box);
  return box;
}

/// A gently curved line through the points that never overshoots them (monotone cubic).
function smoothPath(pts) {
  if (pts.length < 3) return `M${pts.map((p) => p.join(",")).join(" L")}`;
  const n = pts.length;
  const dx = [], slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    slope[i] = (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  const t = [slope[0]];
  for (let i = 1; i < n - 1; i++) t[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  t[n - 1] = slope[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / slope[i], b = t[i + 1] / slope[i], h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); t[i] = s * a * slope[i]; t[i + 1] = s * b * slope[i]; }
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    d += ` C${x0 + dx[i] / 3},${y0 + (t[i] * dx[i]) / 3} ${x1 - dx[i] / 3},${y1 - (t[i + 1] * dx[i]) / 3} ${x1},${y1}`;
  }
  return d;
}

// MARK: This month

function thisMonthCard(model, openPage) {
  const month = thisMonth(model);
  const range = `${formatDate(month.start, { month: "short", day: "numeric" })} – ${formatDate(today(), { month: "short", day: "numeric" })}`;
  const left = month.expenseBudget - month.expenseActual;
  const progress = month.expenseBudget > 0 ? month.expenseActual / month.expenseBudget : 0;
  const percent = `${Math.round(progress * 100)}%`;
  return card({ title: "This Month", iconName: "chart", color: colors.insights, action: { title: "Insights", onClick: () => openPage("insights") } },
    el("p", { className: "caption" }, `${range} · Cleared only`),
    el("div", { className: "stats" },
      stat("Cash In", month.cashIn),
      stat("Cash Out", -month.cashOut),
      stat("Net", month.net),
      stat(left >= 0 ? "Budget Left" : "Over Budget", left)),
    month.expenseBudget > 0 ? el("button", { type: "button", className: "budget-line plain-button", title: "Open Budget", onClick: () => openPage("budget") },
      el("div", { className: `budget-bar ${progress > 1 ? "over" : ""}`, role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(progress * 100), "aria-label": "Budget used" },
        el("span", { style: `width: ${Math.min(progress, 1) * 100}%` })),
      el("span", { className: `caption ${progress > 1 ? "negative" : ""}` }, `${percent} of ${money(month.expenseBudget)} budget`)) : null);
}

// MARK: Account balances

function balancesCard(model, openAccount, prefs, setPref) {
  const open = model.openAccounts.filter((a) => !a.isHiddenFromDashboard);
  const total = (accounts) => accounts.reduce((s, a) => s + model.balance(a).cleared, 0);
  const lines = [
    { title: "Checking", iconName: "cash", color: colors.cash, accounts: open.filter((a) => a.kind === "checking") },
    { title: "Savings", iconName: "savings", color: colors.cash, accounts: open.filter((a) => a.kind === "savings") },
    { title: "Credit Cards", iconName: "credit", color: colors.credit, accounts: open.filter((a) => a.kind === "credit") },
    { title: "Investments", iconName: "investments", color: colors.investments, accounts: open.filter((a) => a.kind === "investment") },
    { title: "Loans", iconName: "loans", color: colors.loans, accounts: open.filter((a) => ["mortgage", "autoLoan", "loan"].includes(a.kind)) },
  ].filter((line) => line.accounts.length > 0);

  const expanded = prefs.balancesExpanded;
  const hideZero = prefs.hideZeroCards;
  const toggle = el("button", {
    type: "button", className: "disclosure", "aria-expanded": String(expanded),
    onClick: () => setPref("balancesExpanded", !expanded),
  }, badge("cash", colors.accounts), el("h3", {}, "Account Balances"), icon("chevron", `icon chevron ${expanded ? "open" : ""}`));

  const split = (label, cents) => el("span", { className: "split" }, el("span", { className: "muted" }, label), " ", amount(cents));

  let content;
  if (!expanded) {
    content = el("div", { className: "balance-tiles" }, lines.map((line) =>
      el("div", { className: "tile" },
        el("div", { className: "tile-title" }, badge(line.iconName, line.color, 24), line.title),
        amount(total(line.accounts), "tile-value"),
        el("div", { className: "tile-splits" },
          split("Personal", total(line.accounts.filter((a) => a.ownership !== "joint"))),
          split("Joint", total(line.accounts.filter((a) => a.ownership === "joint")))))));
  } else {
    const hiddenCount = model.openAccounts.filter((a) => isZeroBalanceCard(model, a)).length;
    content = el("div", {},
      el("div", { className: "account-groups" }, groups.map((group) => {
        const accounts = model.openAccounts.filter((a) => groupOf(a) === group.key && !a.isHiddenFromDashboard && !(hideZero && isZeroBalanceCard(model, a)));
        if (!accounts.length) return null;
        return el("div", { className: "account-group" },
          el("div", { className: "group-header", style: `color: ${colors[group.key]}` }, el("span", {}, group.title), amount(total(accounts))),
          accounts.map((account) => {
            const balance = model.balance(account);
            return el("button", { type: "button", className: "account-row", onClick: () => openAccount(account) },
              badge(kindIcons[account.kind], colors[groupOf(account)], 24),
              el("span", { className: "account-name" }, el("span", {}, account.title), account.institution ? el("span", { className: "caption" }, account.institution) : null),
              el("span", { className: "account-amounts" }, amount(balance.cleared),
                balance.cleared !== balance.expected ? amount(balance.expected, "expected") : null));
          }));
      })),
      el("label", { className: "check" },
        el("input", { type: "checkbox", checked: hideZero, onChange: (e) => setPref("hideZeroCards", e.target.checked) }),
        hiddenCount && hideZero ? `Hide $0 Credit Cards (${hiddenCount} hidden)` : "Hide $0 Credit Cards"));
  }
  return el("section", { className: "card", style: `--tint: ${colors.accounts}` },
    el("header", { className: "card-header" }, toggle), content);
}

const groupOf = (account) => ({ checking: "cash", savings: "cash", credit: "credit", investment: "investments" }[account.kind] ?? "loans");

// MARK: Heads up, recurring, events

function lowBalanceCard(lows, openAccount, openForecast) {
  return card({ title: "Heads Up", iconName: "alert", color: colors.alert, className: "warning", action: { title: "Balance Forecast", onClick: openForecast } },
    lows.map(({ account, low }) => el("button", { type: "button", className: "item-row", onClick: () => openAccount(account) },
      el("span", { className: "item-text" }, el("span", {}, account.title),
        el("span", { className: "caption" }, `Projected low on ${formatDate(low.date, { weekday: "long", month: "short", day: "numeric" })}`)),
      amount(low.balanceCents, "strong"))),
    el("p", { className: "caption" }, "Move money before then, or adjust upcoming transactions."));
}

function upcomingCard(model, openRecurring) {
  const items = upcomingItems(model, 21);
  return card({ title: "Recurring", iconName: "repeat", color: colors.recurring, action: { title: "See All", onClick: openRecurring } },
    items.length === 0 ? el("p", { className: "muted" }, "Nothing due in the next three weeks.") : null,
    items.slice(0, 10).map((item) => el("div", { className: "item-row" },
      el("span", { className: "item-text" }, el("span", { className: "truncate" }, item.name), el("span", { className: "caption truncate" }, item.detail)),
      el("span", { className: "item-end" }, amount(item.amountCents),
        el("span", { className: `caption ${item.daysUntil <= 3 ? "soon" : ""}` }, countdownText(item.daysUntil))))),
    items.length > 10 ? el("p", { className: "caption" }, `${items.length - 10} more in the next three weeks`) : null);
}

function eventsCard(model, openEvents) {
  const countdowns = eventCountdowns(model);
  const eventIcons = { birthday: "gift", anniversary: "heart", specialDay: "star" };
  return card({ title: "Upcoming Events", iconName: "gift", color: colors.events, action: { title: "See All", onClick: openEvents } },
    countdowns.length === 0 ? el("p", { className: "muted" }, "Birthdays and anniversaries added in the app count down here.") : null,
    countdowns.slice(0, 8).map((c) => el("div", { className: "item-row" },
      el("span", { className: "event-icon" }, icon(eventIcons[c.event.kind] ?? "star")),
      el("span", { className: "item-text" }, el("span", {}, c.event.name),
        el("span", { className: "caption" }, formatDate(c.nextDate, { weekday: "short", month: "short", day: "numeric" }))),
      el("span", { className: `countdown ${c.daysUntil <= 7 ? "soon" : ""}` }, eventCountdownText(c.daysUntil)))));
}
