// The New Transaction form, laid out like the app's TransactionEditorView. Its rules are in
// draft.js; saving is app.js's job.

import { el, icon, money } from "./ui.js";
import { transactionTypes } from "./records.js";
import {
  newDraft, matchingType, directionFor, parseCents, problems, usesCheckNumber, payeeIndex,
  payeeSuggestions, applyPayee, visibleCategories, categorySuggestions,
} from "./draft.js";

/// Opens the form. `onSave(draft)` saves it and returns null when it worked, or a message to
/// show; the form stays open with everything still filled in until it has.
export function openEditor({ model, account, onSave }) {
  const draft = newDraft((account && !account.isManual && !account.isClosed ? account : model.registerAccounts[0])?.id ?? null);
  const payees = payeeIndex(model);
  const fields = {};
  let isSaving = false;
  /// Problems are shown once someone tries to save, not while they're still filling it in.
  let showsProblems = false;

  const accountNow = () => model.accounts.find((a) => a.id === draft.accountID);
  const categoryName = () => model.categories.find((c) => c.id === draft.categoryID)?.fullName ?? "";

  const choice = (key, options) => {
    const select = el("select", { id: `new-${key}` }, options.map(([value, title]) => el("option", { value }, title)));
    select.addEventListener("change", () => change(key, select.value));
    return fields[key] = select;
  };
  const input = (key, props) => {
    const node = el("input", { id: `new-${key}`, autocomplete: "off", ...props });
    node.addEventListener("input", () => change(key, node.value, true));
    return fields[key] = node;
  };
  const check = (key) => {
    const node = el("input", { type: "checkbox", id: `new-${key}`, className: "switch", role: "switch" });
    node.addEventListener("change", () => change(key, node.checked));
    return fields[key] = node;
  };

  function change(key, value, isTyping = false) {
    draft[key] = value;
    // Type and direction always agree: changing either one updates the other.
    if (key === "type") draft.direction = directionFor(value, draft.direction);
    if (key === "direction") draft.type = matchingType(draft.type, value);
    update(isTyping ? key : null);
  }

  /// Shows the draft in the form, leaving alone the field being typed in.
  function update(typing = null) {
    const show = (key, value) => { if (key !== typing && fields[key].value !== value) fields[key].value = value; };
    show("accountID", draft.accountID ?? "");
    show("type", draft.type);
    show("amount", draft.amount);
    show("date", draft.date);
    show("payee", draft.payee);
    show("checkNumber", draft.checkNumber);
    show("notes", draft.notes);
    for (const button of directions.children) {
      const on = button.dataset.value === draft.direction;
      button.classList.toggle("selected", on);
      button.setAttribute("aria-pressed", String(on));
    }
    fields.isCleared.checked = draft.isCleared;
    // A posted amount is a real amount.
    fields.isVerified.checked = draft.isVerified || draft.isCleared;
    fields.isVerified.disabled = draft.isCleared;
    checkRow.hidden = !usesCheckNumber(draft, accountNow());
    const found = showsProblems ? problems(draft) : {};
    for (const [key, node] of Object.entries(messages)) {
      node.textContent = found[key] ?? "";
      node.hidden = !found[key];
      fields[key === "account" ? "accountID" : key].setAttribute("aria-invalid", String(Boolean(found[key])));
    }
  }

  const messages = {};
  const message = (key) => (messages[key] = el("p", { className: "field-error", id: `new-${key}-problem`, hidden: true }));
  const row = (key, label, control, ...more) => el("div", { className: "form-row" },
    el("label", { for: `new-${key}` }, label), el("div", { className: "form-control" }, control, ...more));

  const directions = el("div", { className: "segmented", role: "group", "aria-label": "Direction" },
    [["out", "Money Out"], ["in", "Money In"]].map(([value, title]) =>
      el("button", { type: "button", "data-value": value, onClick: () => change("direction", value) }, title)));

  const amountField = input("amount", { type: "text", inputmode: "decimal", placeholder: "$0.00", "aria-describedby": "new-amount-problem" });
  amountField.addEventListener("blur", () => {
    const cents = parseCents(draft.amount);
    if (cents != null) amountField.value = draft.amount = money(cents);
  });

  const payeeField = suggestingField({
    input: input("payee", { type: "text", placeholder: "Vendor or person", "aria-describedby": "new-payee-problem" }),
    suggest: (text) => payeeSuggestions(payees, text).map((entry) => ({ title: entry.name, entry })),
    onChoose: ({ entry }) => { applyPayee(draft, entry); update(); categoryField.show(categoryName()); },
  });

  const categoryInput = el("input", { id: "new-category", type: "text", autocomplete: "off", placeholder: "None" });
  const choose = (id) => { draft.categoryID = id; categoryField.show(categoryName()); };
  const options = (categories) => categories.map((c) => ({ title: c.fullName, id: c.id }));
  const categoryField = suggestingField({
    input: categoryInput,
    suggest: (text) => (text.trim() === categoryName() ? [] : options(categorySuggestions(visibleCategories(model, draft.categoryID), text))),
    noMatch: (text) => (text.trim() && text.trim() !== categoryName() ? `No category matches “${text.trim()}”` : null),
    browse: { label: "Browse Categories", items: () => [{ title: "None", id: null }, ...options(visibleCategories(model, draft.categoryID))] },
    onChoose: ({ id }) => choose(id),
    // An exact name chooses that category, an empty field chooses None, and anything else puts
    // back the category that was chosen.
    onLeave: (text) => {
      const query = text.trim().toLowerCase();
      const exact = visibleCategories(model, draft.categoryID).find((c) => c.fullName.toLowerCase() === query);
      choose(query ? exact?.id ?? draft.categoryID : null);
    },
  });

  const checkRow = row("checkNumber", "Check Number", input("checkNumber", { type: "text", inputmode: "numeric" }));
  const failure = el("p", { className: "error", role: "alert", hidden: true });
  const saveButton = el("button", { type: "submit" }, "Save");
  const cancelButton = el("button", { type: "button", className: "secondary", onClick: () => dialog.close() }, "Cancel");

  const form = el("form", { noValidate: true },
    el("h2", { id: "new-title" }, "New Transaction"),
    el("div", { className: "form-group" },
      row("accountID", "Account", choice("accountID", model.registerAccounts.map((a) => [a.id, a.title])), message("account")),
      row("type", "Type", choice("type", Object.entries(transactionTypes).filter(([key]) => key !== "transfer"))),
      el("div", { className: "form-row" }, el("span", { className: "form-label" }, "Direction"), el("div", { className: "form-control" }, directions)),
      row("amount", "Amount", amountField, message("amount")),
      row("date", "Date", input("date", { type: "date" }), message("date"))),
    el("div", { className: "form-group" },
      row("payee", "To/From", payeeField.node, message("payee")),
      row("category", "Category", categoryField.node)),
    el("div", { className: "form-group" },
      checkRow,
      row("notes", "Notes", input("notes", { type: "text" })),
      row("isCleared", "Cleared", check("isCleared")),
      row("isVerified", "Amount Verified", check("isVerified"))),
    el("p", { className: "caption" }, "Transfers, card payments, and splits are added in the app for now."),
    failure,
    el("div", { className: "form-buttons" }, cancelButton, saveButton));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isSaving) return;
    categoryField.leave();
    const found = problems(draft);
    showsProblems = true;
    update();
    const first = Object.keys(found)[0];
    if (first) return fields[first === "account" ? "accountID" : first].focus();
    isSaving = true;
    failure.hidden = true;
    saveButton.textContent = "Saving…";
    for (const control of form.elements) control.disabled = true;
    const text = await onSave({ ...draft });
    if (!text) return dialog.close();
    isSaving = false;
    saveButton.textContent = "Save";
    for (const control of form.elements) control.disabled = false;
    update();
    failure.textContent = text;
    failure.hidden = false;
  });

  const dialog = el("dialog", { id: "editor", className: "editor", "aria-labelledby": "new-title" }, form);
  // Escape doesn't throw away what's been filled in without asking, or interrupt a save.
  dialog.addEventListener("cancel", (event) => {
    if (event.target !== dialog) return;
    const hasEntries = draft.amount.trim() || draft.payee.trim() || draft.notes.trim();
    if (isSaving || (hasEntries && !confirm("Discard this transaction?"))) event.preventDefault();
  });
  dialog.addEventListener("close", () => dialog.remove());
  update();
  document.body.append(dialog);
  dialog.showModal();
  amountField.focus();
}

/// A text field with matches listed below as you type. Arrow keys and Return choose one (Return
/// takes the first), Escape closes the list. `browse` adds a button that lists everything.
function suggestingField({ input, suggest, onChoose, onLeave, noMatch, browse }) {
  const list = el("ul", { id: `${input.id}-list`, className: "suggestions", role: "listbox", hidden: true });
  let items = [];
  let active = -1;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);

  function showItems(next, emptyText) {
    items = next;
    active = -1;
    list.replaceChildren(...items.map((item, i) => {
      const option = el("li", { id: `${list.id}-${i}`, role: "option", "aria-selected": "false" }, item.title);
      // Before the field loses focus, so leaving it doesn't undo the choice.
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => pick(i));
      return option;
    }));
    if (!items.length && emptyText) list.append(el("li", { className: "none" }, emptyText));
    list.hidden = !list.children.length;
    input.setAttribute("aria-expanded", String(!list.hidden));
    input.removeAttribute("aria-activedescendant");
  }
  const close = () => showItems([]);
  function pick(i) { const item = items[i]; close(); onChoose(item); }
  function highlight(i) {
    list.children[active]?.setAttribute("aria-selected", "false");
    active = (i + items.length) % items.length;
    const option = list.children[active];
    option.setAttribute("aria-selected", "true");
    option.scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", option.id);
  }
  const leave = () => { close(); onLeave?.(input.value); };

  input.addEventListener("input", () => showItems(suggest(input.value), noMatch?.(input.value)));
  input.addEventListener("blur", leave);
  input.addEventListener("keydown", (event) => {
    if (list.hidden) return;
    if (event.key === "ArrowDown" && items.length) highlight(active + 1);
    else if (event.key === "ArrowUp" && items.length) highlight(active < 0 ? items.length - 1 : active - 1);
    // A payee can be a new name, so Return only takes one that's highlighted there.
    else if (event.key === "Enter" && items.length && (active >= 0 || onLeave)) pick(Math.max(active, 0));
    // Otherwise Return only closes the list, rather than saving a form that's half filled in.
    else if (event.key === "Enter" || event.key === "Escape") close();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  const button = browse && el("button", { type: "button", className: "browse", "aria-label": browse.label, title: browse.label }, icon("list"));
  button?.addEventListener("mousedown", (event) => event.preventDefault());
  button?.addEventListener("click", () => {
    const wasOpen = !list.hidden;
    input.focus();
    if (wasOpen) close(); else showItems(browse.items());
  });
  close();
  return {
    node: el("div", { className: "suggesting" }, el("div", { className: "suggesting-field" }, input, button), list),
    show: (text) => { input.value = text; },
    leave,
  };
}
