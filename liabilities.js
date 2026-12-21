// Liabilities, like the app's: credit cards and loans with usage, interest, payment, and payoff
// estimates, a summary across them, each debt's payment methods compared, and the Payoff Plan.

import { el, amount, money, compactMoney, badge, colors, kindIcons, formatDate, percent, selectChip, toggleChip } from "./ui.js";
import { liabilityMetrics, isZeroBalanceCard, payoffPlan, payoffStrategies, duration } from "./calc.js";
import { paymentMethods } from "./records.js";

const liabilitiesColor = "var(--orange)";
const spendOptions = [3, 6, 9, 12];
const spendMonthsOf = (prefs) => (spendOptions.includes(prefs.liabilitySpendMonths) ? prefs.liabilitySpendMonths : 6);

export function liabilitiesPage({ model, prefs, setPref, go }) {
  const spendMonths = spendMonthsOf(prefs);
  const rows = model.openAccounts
    .filter((a) => a.accountClass === "liability" && !(prefs.hideZeroCards && isZeroBalanceCard(model, a)))
    .map((account) => ({ account, metrics: liabilityMetrics(model, account, spendMonths) }));

  const page = el("div", { className: "report" },
    el("div", { className: "toolbar" },
      selectChip("Spending Average", spendOptions.map((n) => ({ value: n, title: `${n}-Month Spending Average` })), spendMonths, (value) => setPref("liabilitySpendMonths", Number(value))),
      toggleChip("Hide $0 Cards", prefs.hideZeroCards, (on) => setPref("hideZeroCards", on)),
      el("button", { type: "button", className: "secondary toolbar-end", onClick: () => go("#/payoff") }, "Payoff Plan")));
  if (rows.length === 0) {
    page.append(el("section", { className: "card empty" }, "No Credit Cards or Loans"));
    return page;
  }
  page.append(summaryCard(rows));
  const open = (row) => go(`#/liability/${encodeURIComponent(row.account.id)}`);
  page.append(el("div", { className: "card table-card wide-table" }, liabilityTable(rows, open)));
  page.append(el("div", { className: "narrow-list" }, rows.map((row) => listRow(row, open))));
  return page;
}

/// Totals across every debt.
function summaryCard(rows) {
  const cards = rows.filter((r) => r.account.kind === "credit");
  const owed = cards.reduce((s, r) => s + r.metrics.owed, 0);
  const limits = cards.reduce((s, r) => s + r.metrics.creditLimitCents, 0);
  const monthlyCost = rows.reduce((s, r) => s + r.metrics.monthlyCostCents, 0);
  const totalOwed = rows.reduce((s, r) => s + r.metrics.owed, 0);
  const tile = (label, value) => el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), value);
  const usage = limits > 0 ? owed / limits : null;
  return el("section", { className: "card", style: `--tint: ${liabilitiesColor}` },
    el("header", { className: "card-header" }, badge("credit", liabilitiesColor), el("h3", {}, rows.length === 1 ? "1 Card or Loan" : `${rows.length} Cards & Loans`)),
    el("div", { className: "stats" },
      tile("Total Owed", amount(-totalOwed, "stat-value")),
      tile("Card Balances", amount(-owed, "stat-value")),
      tile("Interest & Escrow / Mo", amount(-monthlyCost, "stat-value")),
      usage != null ? tile("Credit Usage", el("div", { className: `stat-value ${usage > 0.3 ? "warn" : ""}` }, percent(usage))) : null));
}

const aprText = (apr) => (apr > 0 ? `${(apr * 100).toFixed(2)}%` : "—");

/// What the chosen method's payoff looks like, in a few words.
export function payoffText(m) {
  if (m.paymentMethod === "fixedPayment" && m.fixedPaymentCents === 0 && m.owed > 0) return "—";
  const payoff = m.chosenOption.payoff;
  switch (payoff.kind) {
    case "paidOff": return "Paid off";
    case "revolving": return "Paid monthly";
    case "never": return "Never at this pace";
    default: return formatDate(payoff.date, { month: "short", year: "numeric" });
  }
}

const signed = (cents) => el("span", { className: `caption ${cents < 0 ? "negative" : "positive"}` }, `${cents >= 0 ? "+" : ""}${money(cents)}`);

function liabilityTable(rows, open) {
  const head = ["Account", "Balance", "Limit", "Usage", "APR", "Interest / Mo", "Payment", "Spend / Mo", "After Payment", "Payoff"];
  return el("table", { className: "register-table liabilities-table" },
    el("thead", {}, el("tr", {}, head.map((h, i) => el("th", { className: i === 0 ? "" : "number" }, h)))),
    el("tbody", {}, rows.map((row) => {
      const m = row.metrics;
      const two = (main, sub) => el("td", { className: "number" }, main, sub ? el("div", {}, sub) : null);
      return el("tr", { className: "clickable", tabIndex: 0, onClick: () => open(row), onKeydown: (e) => { if (e.key === "Enter") open(row); } },
        el("td", {}, el("span", { className: "name-cell" }, badge(kindIcons[row.account.kind], colors[groupOf(row.account)], 22), row.account.title)),
        two(amount(m.balanceCents)),
        two(m.creditLimitCents > 0 ? money(m.creditLimitCents) : "—"),
        two(m.usage != null ? percent(m.usage, 0) : "—"),
        two(aprText(m.apr)),
        two(amount(-m.monthlyCostCents), m.escrowCents > 0 ? el("span", { className: "caption" }, `incl. ${money(m.escrowCents)} escrow`) : null),
        two(money(m.estimatedPaymentCents), el("span", { className: "caption" }, paymentMethods[m.paymentMethod])),
        two(m.monthlySpendCents > 0 ? money(m.monthlySpendCents) : "—"),
        two(amount(m.balanceAfterPaymentCents), signed(m.changeCents)),
        two(payoffText(m)));
    })));
}

function listRow(row, open) {
  const m = row.metrics;
  const line = (label, value) => [el("span", { className: "muted" }, label), el("span", {}, value)];
  return el("button", { type: "button", className: "card liability-row", onClick: () => open(row) },
    el("div", { className: "labeled-row" },
      el("span", { className: "name-cell strong" }, badge(kindIcons[row.account.kind], colors[groupOf(row.account)], 28), row.account.title),
      amount(m.balanceCents, "strong")),
    el("div", { className: "detail-grid" },
      m.usage != null ? line("Usage", `${percent(m.usage, 0)} of ${money(m.creditLimitCents)}`) : null,
      line("APR", m.apr > 0 ? aprText(m.apr) : "Not set"),
      line("Interest / Mo", m.escrowCents > 0 ? `${money(m.monthlyCostCents)} incl. escrow` : money(m.monthlyCostCents)),
      line("Payment", `${money(m.estimatedPaymentCents)} · ${paymentMethods[m.paymentMethod]}`),
      line("After Payment", amount(m.balanceAfterPaymentCents)),
      line("Payoff", payoffText(m))));
}

const groupOf = (account) => (account.kind === "credit" ? "credit" : "loans");

// MARK: One debt's payment methods (LiabilityDetailView)

export function liabilityDetailPage({ model, account, prefs, go }) {
  const spendMonths = spendMonthsOf(prefs);
  const m = liabilityMetrics(model, account, spendMonths);
  const line = (label, value) => el("div", { className: "labeled-row" }, el("span", { className: "muted" }, label), value);
  return el("div", { className: "report narrow-page" },
    el("button", { type: "button", className: "link back", onClick: () => go("#/liabilities") }, "‹ Liabilities"),
    el("section", { className: "card" },
      line("Balance", amount(m.balanceCents)),
      m.usage != null ? line("Usage", el("span", {}, `${percent(m.usage, 0)} of ${money(m.creditLimitCents)}`)) : null,
      line("APR", el("span", {}, `${(m.apr * 100).toFixed(2)}%`)),
      line("Interest per Month", el("span", { className: "amount" }, money(m.monthlyInterestCents))),
      m.escrowCents > 0 ? line("Escrow per Month", el("span", { className: "amount" }, money(m.escrowCents))) : null,
      account.kind === "credit" ? line("Typical Spending per Month", el("span", { className: "amount" }, money(m.monthlySpendCents))) : null),
    el("p", { className: "caption" }, `Interest uses the daily rate for a 30-day month. Spending is the average of purchases over the last ${spendMonths} full months; change this in Liabilities.`),
    el("h3", { className: "section-title" }, "Payment Methods"),
    el("div", { className: "list-card" }, m.options().map((option) => optionRow(option, option.method === m.paymentMethod))),
    el("p", { className: "caption" }, "“After” is the balance after one month of payment, interest, escrow, and typical spending. Payoff keeps adding typical spending each month. The checked method is the one this account uses; choose a different one in the app."));
}

function optionRow(option, isChosen) {
  const payoff = option.payoff;
  let text;
  switch (payoff.kind) {
    case "paidOff": text = "Paid off"; break;
    case "revolving": text = "Paid each month; spending keeps a balance"; break;
    case "never": text = "Never: payment doesn’t cover interest and spending"; break;
    default:
      text = payoff.months === 1 ? "1 month" : `${payoff.months} months`;
      if (payoff.months > 1) text += ` · ${formatDate(payoff.date, { month: "short", year: "numeric" })}`;
      if (payoff.interestCents > 0) text += ` · ${money(payoff.interestCents)} interest`;
  }
  return el("div", { className: `list-row option-row ${isChosen ? "chosen" : ""}`, "aria-current": isChosen ? "true" : null },
    el("span", { className: "option-mark", "aria-hidden": "true" }, isChosen ? "✓" : ""),
    el("div", { className: "item-text" },
      el("div", { className: "labeled-row" }, el("strong", {}, paymentMethods[option.method]), el("strong", { className: "amount" }, money(option.paymentCents))),
      el("div", { className: "option-lines" },
        el("span", { className: "muted" }, "After"), amount(option.balanceAfterCents), signed(option.changeCents),
        el("span", { className: "muted" }, "Payoff"), el("span", { className: "span-two" }, text))));
}

// MARK: Payoff Plan (PayoffPlanView)

const extraChoices = [0, 5_000, 10_000, 25_000, 50_000, 100_000, 200_000];

export function payoffPage({ model, prefs, setPref, go }) {
  const strategy = payoffStrategies[prefs.payoffStrategy] ? prefs.payoffStrategy : "avalanche";
  const extraCents = extraChoices.includes(prefs.payoffExtraCents) ? prefs.payoffExtraCents : 0;
  const includesMortgage = prefs.payoffIncludesMortgage ?? false;
  const plan = payoffPlan(model, { strategy, extraCents, includesMortgage, spendMonths: spendMonthsOf(prefs) });

  const page = el("div", { className: "report" },
    el("button", { type: "button", className: "link back", onClick: () => go("#/liabilities") }, "‹ Liabilities"),
    el("div", { className: "toolbar" },
      el("div", { className: "segmented", role: "group", "aria-label": "Strategy" }, Object.entries(payoffStrategies).map(([key, s]) =>
        el("button", { type: "button", className: key === strategy ? "selected" : "", "aria-pressed": String(key === strategy), onClick: () => setPref("payoffStrategy", key) }, s.title))),
      selectChip("Extra Each Month", extraChoices.map((c) => ({ value: c, title: c === 0 ? "No Extra" : `${money(c, { whole: true })} a Month` })), extraCents, (value) => setPref("payoffExtraCents", Number(value))),
      toggleChip("Include Mortgage", includesMortgage, (on) => setPref("payoffIncludesMortgage", on))));

  if (plan.debts.length === 0) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, "No Debts to Plan"),
      el("p", {}, includesMortgage ? "No credit card or loan carries a balance from month to month."
        : "No credit card or loan carries a balance from month to month. Turn on Include Mortgage to plan it too.")));
    return page;
  }
  page.append(summary(plan));
  if (plan.plan.balances.length > 2) page.append(owedChart(plan));
  page.append(orderCard(plan),
    el("p", { className: "caption" }, "Each debt keeps its current payment from Liabilities, and the extra amount goes to one debt at a time. When a debt is paid off, its payment moves to the next. Assumes no new charges; cards paid in full each month aren’t debt and are left out."));
  return page;
}

function summary(plan) {
  const outcome = plan.plan;
  const tile = (label, value) => el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), value);
  return el("section", { className: "card", style: `--tint: ${liabilitiesColor}` },
    el("header", { className: "card-header" }, badge("credit", liabilitiesColor),
      el("div", {}, el("h3", { className: "headline" }, outcome.debtFreeDate ? `Debt-free by ${formatDate(outcome.debtFreeDate, { month: "long", year: "numeric" })}` : "Payments don’t keep up with interest"),
        el("p", { className: "caption" }, payoffStrategies[plan.strategy].explanation))),
    el("div", { className: "stats" },
      tile("Time", el("div", { className: "stat-value" }, outcome.months != null ? duration(outcome.months) : "Never")),
      tile("Paid Each Month", el("div", { className: "stat-value amount" }, money(plan.monthlyBudgetCents))),
      tile("Total Interest", el("div", { className: "stat-value amount" }, money(outcome.totalInterestCents))),
      tile("Owed Today", el("div", { className: "stat-value amount" }, money(plan.debts.reduce((s, d) => s + d.owedCents, 0))))),
    comparisonLines(plan).map((line) => el("p", { className: "muted comparison" }, `↳ ${line}`)));
}

/// Savings against current payments only, and how the other strategy compares.
function comparisonLines(plan) {
  const lines = [];
  const outcome = plan.plan;
  const baseline = plan.currentPaymentsOnly;
  if (plan.extraCents > 0) {
    const saved = baseline.totalInterestCents - outcome.totalInterestCents;
    if (outcome.months != null && baseline.months != null && baseline.months > outcome.months) {
      lines.push(`${duration(baseline.months - outcome.months)} sooner and ${money(Math.max(saved, 0))} less interest than current payments alone.`);
    } else if (outcome.months != null && baseline.months == null) {
      lines.push("Current payments alone never pay everything off; the extra makes it possible.");
    }
  }
  const otherTitle = plan.strategy === "avalanche" ? "Snowball" : "Avalanche";
  const difference = plan.alternative.totalInterestCents - outcome.totalInterestCents;
  if (Math.abs(difference) >= 100) {
    lines.push(difference > 0 ? `${otherTitle} would cost ${money(difference)} more in interest.` : `${otherTitle} would save ${money(-difference)} in interest.`);
  } else if (plan.debts.length > 1) {
    lines.push(`${otherTitle} costs about the same.`);
  }
  return lines;
}

/// Total owed month by month: the plan as a filled line, current payments only dashed.
function owedChart(plan) {
  const series = plan.plan.balances.slice(0, 361);
  const base = plan.extraCents > 0 ? plan.currentPaymentsOnly.balances.slice(0, 361) : [];
  const box = el("div", { className: "bar-chart owed-chart", role: "img", "aria-label": "Total owed over time" });
  const tooltip = el("div", { className: "chart-tooltip", hidden: true });
  box.append(tooltip);
  const draw = () => {
    box.querySelector("svg")?.remove();
    const width = box.clientWidth || 600;
    const height = 200;
    const pad = { left: 8, right: 56, top: 10, bottom: 24 };
    const count = Math.max(series.length, base.length);
    const maxValue = Math.max(...series, ...base, 1);
    const step = niceStep(maxValue / 3);
    const max = Math.ceil(maxValue / step) * step;
    const x = (i) => pad.left + (i / Math.max(1, count - 1)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - v / max) * (height - pad.top - pad.bottom);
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
    // Years at each January on long plans (every other year past six); months on short ones.
    const everyYears = count > 72 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const date = monthsFromNow(i);
      const label = count > 24
        ? date.getMonth() === 0 && date.getFullYear() % everyYears === 0 && x(i) > pad.left + 12
        : i % 3 === 0;
      if (label) add("text", { x: x(i), y: height - 6, class: "axis", "text-anchor": i === 0 ? "start" : "middle" }, formatDate(date, count > 24 ? { year: "numeric" } : { month: "short" }));
    }
    const path = (values) => values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ");
    if (base.length) add("path", { d: path(base), class: "baseline" });
    add("path", { d: `${path(series)} L${x(series.length - 1)},${y(0)} L${x(0)},${y(0)} Z`, class: "owed-fill" });
    add("path", { d: path(series), class: "owed-line" });
    const dot = add("circle", { r: 4.5, class: "owed-dot", visibility: "hidden" });
    const hit = add("rect", { x: pad.left, y: 0, width: width - pad.left - pad.right, height, fill: "transparent" });
    const show = (event) => {
      const rect = svg.getBoundingClientRect();
      const index = Math.max(0, Math.min(series.length - 1, Math.round(((event.clientX - rect.left - pad.left) / (width - pad.left - pad.right)) * (count - 1))));
      dot.setAttribute("cx", x(index)); dot.setAttribute("cy", y(series[index])); dot.setAttribute("visibility", "visible");
      tooltip.replaceChildren(el("strong", {}, formatDate(monthsFromNow(index), { month: "short", year: "numeric" })), el("span", {}, money(series[index])));
      tooltip.hidden = false;
      tooltip.style.left = `${Math.min(Math.max(x(index) - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth)}px`;
      tooltip.style.top = `${pad.top}px`;
    };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", () => { dot.setAttribute("visibility", "hidden"); tooltip.hidden = true; });
    box.prepend(svg);
  };
  new ResizeObserver(() => draw()).observe(box);
  const title = payoffStrategies[plan.strategy].title;
  return el("section", { className: "card", style: `--tint: ${liabilitiesColor}` },
    el("header", { className: "card-header" }, badge("trend", liabilitiesColor), el("h3", {}, "Total Owed")),
    box,
    base.length ? el("div", { className: "chart-legend caption" },
      el("span", { className: "legend-item" }, el("i", { className: "legend-line" }), `${title} plan`),
      el("span", { className: "legend-item" }, el("i", { className: "legend-line dashed" }), "Current payments only")) : null);
}

function monthsFromNow(months) {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

function orderCard(plan) {
  return el("section", { className: "card", style: `--tint: ${liabilitiesColor}` },
    el("header", { className: "card-header" }, badge("list", liabilitiesColor), el("h3", {}, "Payoff Order")),
    el("div", { className: "payoff-order" }, plan.plan.results.map((result, index) =>
      el("div", { className: "list-row" },
        el("span", { className: "order-number" }, index + 1),
        el("div", { className: "item-text" }, el("span", {}, result.debt.name),
          el("span", { className: "caption" }, `${money(result.debt.owedCents)} at ${(result.debt.apr * 100).toFixed(2)}% · ${money(result.debt.paymentCents)} a month`)),
        el("div", { className: "item-end" },
          el("strong", { className: result.months == null ? "negative" : "" }, result.payoffDate ? formatDate(result.payoffDate, { month: "short", year: "numeric" }) : "Never"),
          el("span", { className: "caption" }, `${money(result.interestCents)} interest`))))));
}
