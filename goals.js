// Savings Goals, like the app's: money set aside for specific things, with what to save each
// month to be ready on time. Totals across active goals, then a card per goal; archived goals
// fold away at the end. View only: goals are added and updated in the app.

import { el, money, badge, colors, icon, formatDate } from "./ui.js";
import { goalProgress } from "./calc.js";

export function goalsPage({ model, view, setView }) {
  const active = model.goals.filter((g) => !g.isArchived);
  const archived = model.goals.filter((g) => g.isArchived);
  const page = el("div", { className: "report" });
  if (model.goals.length === 0) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, "No Savings Goals"),
      el("p", {}, "Goals added in the app appear here, with what to save each month to be ready on time.")));
    return page;
  }
  if (active.length) {
    page.append(summaryCard(active), el("div", { className: "goal-grid" }, active.map(goalCard)));
  }
  if (archived.length) {
    const open = view.showsArchived ?? false;
    page.append(el("button", { type: "button", className: "list-toggle archived-toggle", "aria-expanded": String(open), onClick: () => setView({ showsArchived: !open }, { keepScroll: true }) },
      el("div", { className: "list-header" }, icon("chevron", `icon chevron ${open ? "open" : "closed"}`), el("h3", {}, `Archived (${archived.length})`))));
    if (open) page.append(el("div", { className: "goal-grid" }, archived.map(goalCard)));
  }
  return page;
}

/// Totals across active goals.
function summaryCard(goals) {
  const saved = goals.reduce((s, g) => s + g.savedCents, 0);
  const target = goals.reduce((s, g) => s + g.targetCents, 0);
  const progress = goals.map((g) => goalProgress(g));
  const monthly = progress.reduce((s, p) => s + (p.monthlyNeededCents ?? 0), 0);
  const behind = progress.filter((p) => p.status === "behind").length;
  const tile = (label, value, className = "") => el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), el("div", { className: `stat-value ${className}` }, value));
  return el("section", { className: "card", style: `--tint: ${colors.goals}` },
    el("header", { className: "card-header" }, badge("target", colors.goals), el("h3", {}, goals.length === 1 ? "1 Goal" : `${goals.length} Goals`)),
    el("div", { className: "stats" },
      tile("Saved", money(saved), "amount"),
      tile("Targets", money(target), "amount"),
      tile("Set Aside / Month", money(monthly), "amount"),
      tile("Status", behind === 0 ? "All on track" : behind === 1 ? "1 behind" : `${behind} behind`, behind ? "warn" : "")),
    el("div", { className: "budget-bar", role: "progressbar", "aria-label": "Saved toward all goals", "aria-valuenow": Math.round((target ? Math.min(saved / target, 1) : 0) * 100) },
      el("span", { style: `width: ${(target ? Math.min(saved / target, 1) : 0) * 100}%` })));
}

const statusStyles = {
  funded: ["Fully saved", "var(--positive)"],
  onTrack: ["On track", "var(--accent)"],
  behind: [null, "var(--orange)"],
  noDate: ["No date set", "var(--muted)"],
  pastDue: ["Date passed", "var(--negative)"],
};

function goalCard(goal) {
  const progress = goalProgress(goal);
  const [label, color] = statusStyles[progress.status];
  const dateLine = [goal.targetDate ? `By ${formatDate(goal.targetDate, { month: "short", day: "numeric", year: "numeric" })}` : "No date", goal.repeatsYearly ? "Every year" : null].filter(Boolean).join(" · ");
  return el("section", { className: `card goal-card ${goal.isArchived ? "archived" : ""}` },
    el("div", { className: "goal-top" },
      ring(progress),
      el("div", { className: "item-text" },
        el("strong", {}, goal.name),
        el("span", { className: "caption" }, dateLine),
        el("span", { className: "pill", style: `--pill: ${color}` }, label ?? `Behind by ${money(progress.behindCents)}`))),
    el("div", { className: "labeled-row goal-amounts" },
      el("div", {}, el("div", { className: "caption" }, "Saved"), el("strong", { className: "amount" }, `${money(goal.savedCents)} of ${money(goal.targetCents)}`)),
      progress.monthlyNeededCents > 0 && !goal.isArchived
        ? el("div", { className: "align-end" }, el("div", { className: "caption" }, "Set Aside"), el("strong", { className: "amount" }, `${money(progress.monthlyNeededCents)} / mo`))
        : null),
    goal.account ? el("span", { className: "caption" }, `Kept in ${goal.account.title}`) : null,
    goal.notes ? el("p", { className: "caption" }, goal.notes) : null);
}

/// Saved so far as a ring: green when fully saved, the accent color otherwise.
function ring(progress) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 52 52");
  svg.setAttribute("class", "goal-ring");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${Math.round(progress.fraction * 100)}% saved`);
  const r = 23;
  const length = 2 * Math.PI * r;
  for (const [className, dash] of [["track", length], ["fill", progress.fraction * length]]) {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", 26); circle.setAttribute("cy", 26); circle.setAttribute("r", r);
    circle.setAttribute("class", `${className} ${progress.status === "funded" ? "funded" : ""}`);
    circle.setAttribute("stroke-dasharray", `${dash} ${length}`);
    svg.append(circle);
  }
  return el("span", { className: "ring-wrap" }, svg, icon("target"));
}
