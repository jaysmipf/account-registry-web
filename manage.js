// The Manage pages: every account, and every category with its budget (the app's
// AccountsManagerView and CategoriesManagerView). Clicking a row opens its form.

import { el, icon, amount, money, badge, colors, kindIcons, categoryIcon } from "./ui.js";
import { groups, kinds, compareNames } from "./records.js";
import { ownerships, categoryKinds } from "./items.js";

const groupOf = (account) => kinds[account.kind].group;

/// A row that opens a form, with a small button beside it for a quick change.
const manageRow = ({ id, isDimmed, lead, title, detail, trailing, onOpen, quick, extra, isSaving }) =>
  el("div", { className: `list-row manage-row ${isDimmed ? "inactive" : ""}` },
    el("button", { type: "button", id: `item-open-${id}`, className: "plain-button manage-open", "aria-haspopup": "dialog", disabled: isSaving, onClick: onOpen },
      lead, el("span", { className: "manage-text" }, el("span", { className: "manage-title" }, title), el("span", { className: "caption" }, detail)), trailing),
    extra,
    el("button", { type: "button", id: `item-quick-${id}`, className: "secondary small-button", disabled: isSaving, "aria-label": `${quick.title} ${title}`, onClick: quick.onClick }, quick.title));

const listSection = (title, lead, rows) => el("section", { className: "list-section", "aria-label": title },
  el("div", { className: "list-header" }, lead, el("h3", {}, title), el("span", { className: "count" }, rows.length)), el("div", { className: "list-card" }, rows));

const newButton = (id, title, onClick) => el("button", { type: "button", id, className: "small-button", onClick }, title);

export function accountsPage({ model, managing }) {
  const row = (account) => manageRow({
    id: account.id, title: account.title, isDimmed: account.isClosed, isSaving: managing.isSaving(account.id),
    lead: badge(kindIcons[account.kind], colors[groupOf(account)], 30),
    detail: [kinds[account.kind].title, ownerships[account.ownership], account.isManual ? "Manual" : null,
      account.isHiddenFromDashboard ? "Hidden from Dashboard" : null, account.institution].filter(Boolean).join(" · "),
    trailing: amount(model.balance(account).cleared),
    onOpen: () => managing.openAccount(account),
    quick: { title: account.isClosed ? "Reopen" : "Close", onClick: () => managing.setClosed(account, !account.isClosed) },
  });
  const closed = model.accounts.filter((a) => a.isClosed);
  const sections = groups.map(({ key, title }) => [title, model.openAccounts.filter((a) => groupOf(a) === key)]).concat([["Closed", closed]]);
  return el("div", { className: "manage" },
    el("div", { className: "manage-top" }, el("p", { className: "muted" }, "Closing an account keeps its history."),
      newButton("new-item", "New Account", () => managing.openAccount())),
    model.accounts.length ? sections.filter(([, list]) => list.length).map(([title, list]) => listSection(title, null, list.map(row)))
      : el("div", { className: "card empty" }, "No accounts yet."));
}

export function categoriesPage({ model, view, setView, managing, openCategory }) {
  const query = (view.search ?? "").trim().toLowerCase();
  const byGroup = new Map();
  for (const category of model.categories) {
    if (query && !category.fullName.toLowerCase().includes(query)) continue;
    byGroup.set(category.group, [...(byGroup.get(category.group) ?? []), category]);
  }
  const total = model.categories.filter((c) => c.kind === "expense" && !c.excludeFromBudget).reduce((sum, c) => sum + c.monthlyBudgetCents, 0);
  const row = (category) => {
    const months = category.budgetAmounts.size;
    return manageRow({
      id: category.id, title: category.name || category.fullName || "Untitled", isDimmed: category.isHidden, isSaving: managing.isSaving(category.id),
      detail: [categoryKinds[category.kind] ?? "Expense", category.excludeFromBudget ? "Not budgeted" : null, category.isHidden ? "Hidden" : null,
        months ? `${months} custom month${months === 1 ? "" : "s"}` : null].filter(Boolean).join(" · "),
      trailing: category.excludeFromBudget || category.kind === "other" ? null : el("span", { className: "amount muted" }, money(category.monthlyBudgetCents)),
      extra: el("button", { type: "button", id: `item-history-${category.id}`, className: "row-button", "aria-label": `Last 12 months of ${category.fullName}`, title: "Last 12 Months", onClick: () => openCategory(category) }, icon("chart")),
      onOpen: () => managing.openCategory(category),
      quick: { title: category.isHidden ? "Show" : "Hide", onClick: () => managing.setHidden(category, !category.isHidden) },
    });
  };
  const search = el("input", { type: "search", id: "category-search", placeholder: "Search categories", value: view.search ?? "", "aria-label": "Search categories" });
  search.addEventListener("input", () => setView({ search: search.value }, { keepFocus: "category-search" }));
  const sorted = [...byGroup].sort(([a], [b]) => compareNames(a, b));
  return el("div", { className: "manage" },
    el("div", { className: "card" }, el("div", { className: "labeled-row" }, el("span", {}, "Monthly Budget"), el("strong", { className: "amount" }, money(total))),
      el("p", { className: "caption" }, "The usual monthly total of expense budgets. Choose a category to change its budget, month-by-month amounts, or name.")),
    el("div", { className: "manage-top" }, el("label", { className: "search" }, icon("search"), search), newButton("new-item", "New Category", () => managing.openCategory())),
    sorted.length ? sorted.map(([group, list]) => listSection(group || "No Group", categoryIcon(group), list.sort((a, b) => compareNames(a.name, b.name)).map(row)))
      : el("div", { className: "card empty" }, model.categories.length ? "No categories match." : "No categories yet."));
}
