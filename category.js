// One category's last 12 months against its budget, with the totals to compare them with (the
// app's CategoryDetailView). Opens from Budget and from Categories & Budgets.

import { el, money, formatDate, icon } from "./ui.js";
import { categoryHistory } from "./calc.js";
import { upcomingMonths } from "./items.js";
import { barChart } from "./trends.js";

export function categoryPage({ model, category, back, managing }) {
  const history = categoryHistory(model, category);
  const row = (title, cents) => el("div", { className: "list-row labeled-row" }, el("span", {}, title), el("span", { className: "amount" }, money(cents)));
  const section = (title, note, ...rows) => el("section", { className: "list-section", "aria-label": title },
    el("div", { className: "list-header" }, el("h3", {}, title)), el("div", { className: "list-card" }, rows), note ? el("p", { className: "caption setting-note" }, note) : null);
  const ownMonths = upcomingMonths().filter((month) => category.budgetAmounts.has(month));
  const monthTitle = (month) => formatDate(new Date(Math.floor(month / 100), (month % 100) - 1, 1), { month: "long", year: "numeric" });

  return el("div", { className: "report narrow-page" },
    el("div", { className: "manage-top" }, el("button", { type: "button", className: "link back", onClick: back.onClick }, `‹ ${back.title}`),
      el("button", { type: "button", id: "edit-category", className: "secondary small-button", onClick: () => managing.openCategory(category) }, "Edit Category")),
    el("section", { className: "card" }, el("h3", {}, "Last 12 Months"),
      barChart({ months: history.months }, "Monthly totals for the last 12 months, with the budget as a dashed line"),
      el("p", { className: "caption" }, `Bars are actual ${category.kind === "income" ? "income" : "spending"}; the dashed line is the budget.`)),
    section("Compared With", null,
      row("Last Month", history.lastMonthCents),
      row("Total, Last 12 Months", history.last12TotalCents), row("Average, Last 12 Months", history.averageLast12Cents),
      row("Total, Last Year", history.lastYearTotalCents), row("Average, Last Year", history.averageLastYearCents)),
    section("Budget", ownMonths.length ? "Months listed by name use their own amount instead of the usual budget." : null,
      row("Usual Monthly Budget", category.monthlyBudgetCents), row("Yearly", category.monthlyBudgetCents * 12),
      ownMonths.map((month) => row(monthTitle(month), category.budgetAmounts.get(month))),
      category.excludeFromBudget ? el("div", { className: "list-row muted" }, icon("circle"), "Left out of the budget") : null));
}
