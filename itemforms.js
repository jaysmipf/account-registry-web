// The forms for accounts, categories and budgets, and balance updates, laid out like the app's
// AccountEditorView, CategoryEditorView, and BalanceUpdateView. Their rules are in items.js.

import { el, plainMoney } from "./ui.js";
import { categoryField, suggestingField } from "./editor.js";
import { payeeSuggestions } from "./draft.js";
import { kinds, paymentMethods, compareNames } from "./records.js";
import {
  accountDraft, accountDetails, accountProblems, accountClasses, ownerships, isManualByDefault, parsePlain, parseRate, parseSigned, showRate,
  categoryDraft, categoryProblems, categoryKinds, categoryUse, fullNameOf, averageLast12, tooMany, updateDraft, updateProblems,
} from "./items.js";

/// A form in a dialog. `build(form)` returns its sections, made with the helpers it's given;
/// `problems()` says what still has to be filled in; `onSave(draft)` saves and returns null, or a
/// message to show with everything still filled in.
export function openForm({ title, draft, build, problems, refresh, onSave, onDelete, onClose, focus, saveTitle = () => "Save" }) {
  const start = JSON.stringify(draft);
  const fields = {};
  const messages = {};
  const read = {};
  /// Fields that finish what was being typed in them before saving.
  const leaving = [];
  let isSaving = false;
  /// Problems are shown once someone tries to save, not while they're still filling it in.
  let showsProblems = false;

  const get = (key) => read[key].get();
  const bind = (key, node, { get = () => draft[key], set = (value) => { draft[key] = value; }, onChange } = {}) => {
    const isCheck = node.type === "checkbox";
    read[key] = { get, isCheck };
    node.id = `item-${key}`;
    node.setAttribute("aria-describedby", `item-${key}-problem`);
    node.addEventListener(isCheck || node.tagName === "SELECT" ? "change" : "input", () => {
      set(isCheck ? node.checked : node.value);
      onChange?.(draft[key]);
      update(isCheck ? null : key);
    });
    return fields[key] = node;
  };
  const row = (key, label, node) => el("div", { className: "form-row", id: `row-${key}` }, el("label", { for: `item-${key}` }, label),
    el("div", { className: "form-control" }, node, messages[key] = el("p", { className: "field-error", id: `item-${key}-problem`, hidden: true })));
  const form = {
    draft,
    update: () => update(),
    text: (key, label, props = {}, options) => row(key, label, bind(key, el("input", { type: "text", autocomplete: "off", ...props }), options)),
    /// A field that tidies what was typed when you leave it: `show(parse(text))`.
    number: (key, label, parse, show, props = {}, options) => {
      const node = bind(key, el("input", { type: "text", autocomplete: "off", inputmode: "decimal", ...props }), options);
      node.addEventListener("blur", () => {
        const value = node.value.trim() ? parse(node.value) : null;
        if (value == null) return;
        const { set = (text) => { draft[key] = text; } } = options ?? {};
        set(show(value));
        update();
      });
      return row(key, label, node);
    },
    choice: (key, label, options, onChange) => row(key, label,
      bind(key, el("select", {}, Object.entries(options).map(([value, name]) => el("option", { value }, name))), { onChange })),
    toggle: (key, label, onChange) => row(key, label, bind(key, el("input", { type: "checkbox", role: "switch", className: "switch" }), { onChange })),
    /// Buttons side by side, one of them chosen. `options` is [[value, title or icon, spoken name]].
    segmented: (key, label, options, { className = "segmented", onChange } = {}) => {
      const node = fields[key] = el("div", { id: `item-${key}`, className, role: "group", "aria-label": label }, options.map(([value, name, spoken]) =>
        el("button", { type: "button", "data-value": value, "aria-label": spoken, title: spoken, onClick: () => { draft[key] = value; onChange?.(value); update(); } }, name)));
      read[key] = { isChoice: true };
      return el("div", { className: "form-row", id: `row-${key}` }, el("span", { className: "form-label" }, label), el("div", { className: "form-control" }, node));
    },
    category: (key, label, model) => {
      const picker = categoryField({ model, item: draft, id: `item-${key}`, onChange: () => update() });
      fields[key] = picker.input;
      read[key] = { get: picker.name };
      leaving.push(picker.leave);
      return row(key, label, picker.node);
    },
    /// A name, with ones used before listed below as you type. `index` is from `payeeIndex`.
    payee: (key, label, index, { onChange, onChoose }) => row(key, label, suggestingField({
      input: bind(key, el("input", { type: "text", autocomplete: "off", placeholder: "Vendor or person" }), { onChange }),
      suggest: (text) => payeeSuggestions(index, text).map((entry) => ({ title: entry.name, entry })),
      onChoose: ({ entry }) => { onChoose(entry); update(); },
    }).node),
    /// Does `work` right before saving.
    beforeSave: (work) => leaving.push(work),
    group: (heading, note, ...rows) => el("div", { className: "form-section" }, heading ? el("h3", {}, heading) : null,
      el("div", { className: "form-group" }, rows), note ? el("p", { className: "caption" }, note) : null),
  };

  function update(typing = null) {
    for (const [key, node] of Object.entries(fields)) {
      if (read[key].isChoice) {
        for (const button of node.children) {
          const isOn = button.dataset.value === draft[key];
          button.classList.toggle("selected", isOn);
          button.setAttribute("aria-pressed", String(isOn));
        }
      } else if (read[key].isCheck) node.checked = get(key);
      else if (key !== typing && node.value !== get(key)) node.value = get(key);
    }
    refresh?.(draft, fields);
    if (!isSaving) saveButton.textContent = saveTitle(draft);
    const found = showsProblems ? problems(draft) : {};
    for (const [key, node] of Object.entries(messages)) {
      node.textContent = found[key] ?? "";
      node.hidden = !found[key];
      fields[key].setAttribute("aria-invalid", String(Boolean(found[key])));
    }
  }

  const failure = el("p", { className: "error", role: "alert", hidden: true });
  const saveButton = el("button", { type: "submit" }, "Save");
  const deleteButton = onDelete && el("button", { type: "button", id: "delete-item", className: "secondary destructive", onClick: () => {
    if (!isSaving && onDelete.confirm(showFailure)) finish(deleteButton, "Deleting…", onDelete.work);
  } }, "Delete");
  const showFailure = (text) => {
    failure.textContent = text;
    failure.hidden = false;
    failure.scrollIntoView({ block: "nearest" });
  };

  const node = el("form", { noValidate: true }, el("h2", { id: "item-title" }, title), build(form), failure,
    el("div", { className: "form-buttons" }, deleteButton, el("button", { type: "button", className: "secondary", onClick: () => dialog.close() }, "Cancel"), saveButton));

  async function finish(button, busyTitle, work) {
    const was = button.textContent;
    isSaving = true;
    failure.hidden = true;
    button.textContent = busyTitle;
    for (const control of node.elements) control.disabled = true;
    const text = await work();
    if (!text) return dialog.close();
    isSaving = false;
    button.textContent = was;
    for (const control of node.elements) control.disabled = false;
    update();
    showFailure(text);
  }

  node.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isSaving) return;
    for (const leave of leaving) leave();
    showsProblems = true;
    update();
    const [first] = Object.keys(problems(draft));
    if (first) {
      fields[first].closest("details")?.setAttribute("open", "");
      return fields[first].focus();
    }
    finish(saveButton, "Saving…", () => onSave(structuredClone(draft)));
  });

  const dialog = el("dialog", { id: "editor", className: "editor", "aria-labelledby": "item-title" }, node);
  dialog.addEventListener("cancel", (event) => {
    if (event.target !== dialog) return;
    if (isSaving || (JSON.stringify(draft) !== start && !confirm("Discard your changes?"))) event.preventDefault();
  });
  dialog.addEventListener("close", () => { dialog.remove(); onClose?.(); });
  update();
  document.body.append(dialog);
  dialog.showModal();
  (fields[focus] ?? node.querySelector("input, select")).focus();
}

// MARK: Accounts

export function openAccountForm({ account, onSave, onClose }) {
  let details;
  openForm({
    title: account ? "Edit Account" : "New Account",
    draft: accountDraft(account),
    build: ({ draft, text, number, choice, toggle, group }) => {
      const money = (key, label) => number(key, label, parsePlain, plainMoney, { placeholder: "$0.00" });
      details = group("Liability Details", "The fixed payment is compared with the other methods in Liabilities, even when you choose a different method.",
        money("creditLimit", "Credit Limit"), number("apr", "APR", parseRate, showRate, { placeholder: "0.00%" }),
        choice("paymentMethod", "Payment Method", paymentMethods), money("fixedPayment", "Fixed Payment"), money("escrow", "Escrow per Month"));
      return [
        group(null, null, text("name", "Name", { placeholder: "Bank::Checking" }), text("institution", "Institution"), text("number", "Account Number", { placeholder: "xxxx1234" })),
        group(null, "Manual accounts, like investments and loans, are updated with a monthly balance instead of a register. Closed accounts are hidden unless you choose to show them. Accounts hidden from the dashboard still count toward net worth.",
          choice("kind", "Type", Object.fromEntries(Object.entries(kinds).map(([key, { title }]) => [key, title])), (kind) => {
            draft.accountClass = kinds[kind].accountClass;
            if (!account) draft.isManual = isManualByDefault(kind);
          }),
          choice("accountClass", "Class", accountClasses), choice("ownership", "Ownership", ownerships),
          toggle("isManual", "Track Balance Manually"), toggle("isClosed", "Closed"), toggle("isHiddenFromDashboard", "Hide from Dashboard")),
        details,
        account ? el("p", { className: "caption" }, "To stop using an account and keep its history, mark it Closed. Accounts are deleted in the app, which makes a safety backup first.") : null,
      ].filter(Boolean);
    },
    refresh: (draft) => {
      const shows = accountDetails(draft);
      details.hidden = !shows.apr;
      // Not on the page yet the first time; these are only shown and hidden inside the section.
      for (const key of ["creditLimit", "escrow"]) details.querySelector(`#row-${key}`).hidden = !shows[key];
    },
    problems: accountProblems,
    onSave,
    onClose,
  });
}

// MARK: Categories

const monthTitle = (month) => new Date(Math.floor(month / 100), (month % 100) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });

export function openCategoryForm({ model, category, onSave, onDelete, onClose }) {
  const average = category ? averageLast12(model, category) : 0;
  const shownAs = el("p", { className: "caption", role: "status" });
  const yearly = el("span", { className: "form-value amount" });
  const groupNames = [...new Set(model.categories.map((c) => c.group).filter(Boolean))].sort(compareNames);
  openForm({
    title: category ? "Edit Category" : "New Category",
    draft: categoryDraft(category),
    build: ({ draft, text, number, choice, toggle, group, update }) => [
      el("div", { className: "form-section" },
        el("div", { className: "form-group" }, text("group", "Group", { placeholder: "Food", list: "category-groups" }), text("name", "Subcategory", { placeholder: "Groceries" })),
        el("datalist", { id: "category-groups" }, groupNames.map((value) => el("option", { value }))), shownAs),
      group(null, "Leave transfers and card payments out of the budget; the purchases are counted where they’re made.",
        choice("kind", "Type", categoryKinds), toggle("excludeFromBudget", "Leave Out of Budget"), toggle("isHidden", "Hide from Pickers")),
      group("Usual Budget", "Used for every month unless you set a different amount below.",
        number("budget", "Monthly Budget", parsePlain, plainMoney, { placeholder: "$0.00" }),
        el("div", { className: "form-row" }, el("span", { className: "form-label" }, "Yearly"), el("div", { className: "form-control" }, yearly)),
        average > 0 ? el("div", { className: "form-row" }, el("button", { type: "button", id: "use-average", className: "link", onClick: () => {
          draft.budget = plainMoney(average);
          update();
        } }, `Use 12-Month Average (${plainMoney(average)})`)) : null),
      group("Different Amount for a Month", "Leave blank to use the usual budget. Useful for annual bills, holidays, or travel.",
        ...Object.keys(draft.months).map((month) => number(`month-${month}`, monthTitle(Number(month)), parsePlain, plainMoney, { placeholder: "Usual" },
          { get: () => draft.months[month], set: (value) => { draft.months[month] = value; } }))),
    ],
    refresh: (draft, fields) => {
      shownAs.textContent = draft.group.trim() ? `Shown as ${fullNameOf(draft)}` : "";
      const cents = parsePlain(draft.budget);
      yearly.textContent = cents == null ? "—" : plainMoney(cents * 12);
      // Categories of the Other type never count in the budget.
      fields.excludeFromBudget.checked = draft.excludeFromBudget || draft.kind === "other";
      fields.excludeFromBudget.disabled = draft.kind === "other";
    },
    problems: (draft) => categoryProblems(draft, model, category?.id),
    onSave,
    onDelete: category && { confirm: (showFailure) => confirmDelete(model, category, showFailure), work: onDelete },
    onClose,
  });
}

/// Asks before deleting a category. False, with the reason shown, when too much uses it.
function confirmDelete(model, category, showFailure) {
  const { transactions, recurring, isTooMany } = categoryUse(model, category);
  if (isTooMany) return showFailure(tooMany), false;
  const count = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
  const uses = [transactions ? count(transactions, "transaction") : null, recurring ? count(recurring, "recurring item") : null].filter(Boolean);
  const effect = uses.length
    ? `${uses.join(" and ")} will become uncategorized. To keep them as they are, hide the category instead.`
    : "Nothing uses this category.";
  return confirm(`Delete ${category.fullName}?\n\n${effect} It will be deleted from the app on all your devices too. Undo can bring it back until you close this page.`);
}

// MARK: Balance updates

export function openUpdateForm({ model, account, onSave, onClose }) {
  openForm({
    title: "Update Balance",
    draft: updateDraft(model, account),
    build: ({ text, number, group }) => [group(account.title, "Enter loan balances as negative amounts.",
      number("balance", "Balance", parseSigned, plainMoney, { inputmode: "text" }), text("date", "As Of", { type: "date" }))],
    problems: updateProblems,
    onSave,
    onClose,
  });
  document.getElementById("item-balance").select();
}
