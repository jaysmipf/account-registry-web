// Savings Goals, like the app's: money set aside for specific things, with what to save each
// month to be ready on time. Totals across active goals, then a card per goal; archived goals
// fold away at the end. Clicking a goal's name opens its form (planning.js).

import { el, money, badge, colors, icon, formatDate, actionMenu } from "./ui.js";
import { goalProgress } from "./calc.js";
import { goalIcon } from "./planitems.js";

export function goalsPage({ model, view, setView, planning }) {
  const card = (goal) => goalCard(goal, planning);
  const newButton = el("button", { type: "button", id: "new-item", className: "small-button", onClick: () => planning.openGoal() }, "New Goal");
  const active = model.goals.filter((g) => !g.isArchived);
  const archived = model.goals.filter((g) => g.isArchived);
  const page = el("div", { className: "report" });
  if (model.goals.length === 0) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, "No Savings Goals"),
      el("p", {}, "Set money aside for yearly bills like property tax or insurance, or for things like a vacation or a new car. Each goal shows what to save each month to be ready on time."), newButton));
    return page;
  }
  page.append(el("div", { className: "manage-top" }, el("p", { className: "muted" }, "Goals only earmark money; they don’t move it or add transactions."), newButton));
  if (active.length) {
    page.append(summaryCard(active), el("div", { className: "goal-grid" }, active.map(card)));
  }
  if (archived.length) {
    const open = view.showsArchived ?? false;
    page.append(el("button", { type: "button", className: "list-toggle archived-toggle", "aria-expanded": String(open), onClick: () => setView({ showsArchived: !open }, { keepScroll: true }) },
      el("div", { className: "list-header" }, icon("chevron", `icon chevron ${open ? "open" : "closed"}`), el("h3", {}, `Archived (${archived.length})`))));
    if (open) page.append(el("div", { className: "goal-grid" }, archived.map(card)));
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

function goalCard(goal, planning) {
  const isSaving = planning.isSaving(goal.id);
  const paidTitle = goal.repeatsYearly ? "Paid, Start Next Year" : "Mark Paid";
  const progress = goalProgress(goal);
  const [label, color] = statusStyles[progress.status];
  const dateLine = [goal.targetDate ? `By ${formatDate(goal.targetDate, { month: "short", day: "numeric", year: "numeric" })}` : "No date", goal.repeatsYearly ? "Every year" : null].filter(Boolean).join(" · ");
  return el("section", { className: `card goal-card ${goal.isArchived ? "archived" : ""}` },
    el("div", { className: "goal-top" },
      ring(progress, goalIcon(goal)),
      el("div", { className: "item-text" },
        el("button", { type: "button", id: `item-open-${goal.id}`, className: "plain-button goal-name", "aria-haspopup": "dialog", disabled: isSaving, onClick: () => planning.openGoal(goal) }, goal.name),
        el("span", { className: "caption" }, dateLine),
        el("span", { className: "pill", style: `--pill: ${color}` }, label ?? `Behind by ${money(progress.behindCents)}`)),
      actionMenu({ id: `item-menu-${goal.id}`, label: `More for ${goal.name}`, disabled: isSaving, actions: [
        { title: "Edit Goal…", onClick: () => planning.openGoal(goal) },
        !goal.isArchived && { title: "Add Money…", onClick: () => planning.adjustGoal(goal, false) },
        !goal.isArchived && { title: "Take Out…", disabled: goal.savedCents === 0, onClick: () => planning.adjustGoal(goal, true) },
        !goal.isArchived && { title: paidTitle, onClick: () => planning.markPaid(goal) },
        { title: goal.isArchived ? "Restore" : "Archive", onClick: () => planning.setArchived(goal, !goal.isArchived) },
        { title: "Delete Goal…", isDestructive: true, onClick: () => planning.deleteGoal(goal) },
      ] })),
    el("div", { className: "labeled-row goal-amounts" },
      el("div", {}, el("div", { className: "caption" }, "Saved"), el("strong", { className: "amount" }, `${money(goal.savedCents)} of ${money(goal.targetCents)}`)),
      progress.monthlyNeededCents > 0 && !goal.isArchived
        ? el("div", { className: "align-end" }, el("div", { className: "caption" }, "Set Aside"), el("strong", { className: "amount" }, `${money(progress.monthlyNeededCents)} / mo`))
        : null),
    goal.account ? el("span", { className: "caption" }, `Kept in ${goal.account.title}`) : null,
    goal.notes ? el("p", { className: "caption" }, goal.notes) : null,
    goal.isArchived ? null : el("div", { className: "goal-buttons" },
      el("button", { type: "button", id: `goal-add-${goal.id}`, className: "secondary small-button", "aria-label": `Add Money to ${goal.name}`, disabled: isSaving, onClick: () => planning.adjustGoal(goal, false) }, "Add Money"),
      ["funded", "pastDue"].includes(progress.status)
        ? el("button", { type: "button", id: `goal-paid-${goal.id}`, className: "small-button", "aria-label": `${paidTitle}: ${goal.name}`, disabled: isSaving, onClick: () => planning.markPaid(goal) }, paidTitle) : null));
}

/// Saved so far as a ring: green when fully saved, the accent color otherwise.
function ring(progress, iconName) {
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
  return el("span", { className: "ring-wrap" }, svg, icon(iconName));
}
