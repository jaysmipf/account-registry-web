// The New Transaction and Edit Transaction form, laid out like the app's TransactionEditorView. Its rules are in
// draft.js; saving is app.js's job.

import { el, icon, plainMoney as money } from "./ui.js";
import { transactionTypes } from "./records.js";
import {
  newDraft, draftOf, matchingType, directionFor, parseCents, problems, usesCheckNumber, payeeIndex,
  payeeSuggestions, applyPayee, visibleCategories, categorySuggestions, newPart, isSameDraft, unassignedCents,
} from "./draft.js";

/// Opens the form, for a new transaction in `account` or to edit `transaction`. `onSave(draft)`
/// saves it and returns null when it worked, or a message to show; the form stays open with
/// everything still filled in until it has. `onDelete({ bothSides })` deletes the transaction, and
/// the other side of a transfer if asked, the same way.
export function openEditor({ model, account, transaction, onSave, onDelete, onClose }) {
  const original = transaction && draftOf(transaction);
  const draft = original ? structuredClone(original)
    : newDraft((account && !account.isManual && !account.isClosed ? account : model.registerAccounts[0])?.id ?? null);
  // A closed account isn't offered, unless the transaction is already in it.
  const accounts = [...model.registerAccounts];
  if (transaction && !accounts.includes(transaction.account)) accounts.unshift(transaction.account);
  const payees = payeeIndex(model);
  const fields = {};
  let isSaving = false;
  /// Problems are shown once someone tries to save, not while they're still filling it in.
  let showsProblems = false;

  const accountNow = () => model.accounts.find((a) => a.id === draft.accountID);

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
    if (draft.transferAccountID === draft.accountID) draft.transferAccountID = null;
    update(isTyping ? key : null);
  }

  /// Shows the draft in the form, leaving alone the field being typed in.
  function update(typing = null) {
    const show = (key, value) => { if (key !== typing && fields[key].value !== value) fields[key].value = value; };
    show("accountID", draft.accountID ?? "");
    const isTransfer = draft.type === "transfer";
    fields.transferAccountID.replaceChildren(...[["", "Choose…"], ...otherAccounts().map((a) => [a.id, a.title])]
      .map(([value, title]) => el("option", { value }, title)));
    fields.transferAccountID.value = draft.transferAccountID ?? "";
    transferLabel.textContent = draft.direction === "out" ? "To Account" : "From Account";
    transferGroup.hidden = !isTransfer;
    payeeGroup.hidden = isTransfer;
    splitGroup.hidden = isTransfer;
    categoryRow.hidden = draft.splits.length > 0;
    showParts(typing);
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
    const found = showsProblems ? problems(draft, original) : {};
    showSplitTotal(found.splits);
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
    onChoose: ({ entry }) => { applyPayee(draft, entry, Boolean(original)); mainCategory.refresh(); update(); },
  });

  const categoryPicker = (item, id, props) => categoryField({ model, item, id, props, onChange: () => update() });
  const mainCategory = categoryPicker(draft, "new-category");

  // The other side of a transfer: any other open account, or the one it's already in.
  const otherAccounts = () => {
    const open = [...model.openAccounts];
    if (transaction?.peer && !open.includes(transaction.peer.account)) open.unshift(transaction.peer.account);
    return open.filter((a) => a.id !== draft.accountID);
  };
  const transferSelect = choice("transferAccountID", []);
  const transferRow = row("transferAccountID", "To Account", transferSelect, message("transferAccountID"));
  const transferLabel = transferRow.querySelector("label");
  const transferGroup = el("div", { className: "form-group" }, transferRow,
    el("p", { className: "caption form-note" }, "Both sides are recorded and stay linked. Payments to a credit card use the Bills::Credit Card and Payments categories, which don’t count as budget spending."));

  // One purchase across several categories. The parts must add up to the amount.
  const partNodes = new Map();
  const setParts = (parts) => { draft.splits = parts; update(); };
  function partNode(part) {
    const picker = categoryPicker(part, `part-${part.id}-category`);
    picker.refresh();
    const textField = (key, props) => {
      const node = el("input", { type: "text", autocomplete: "off", value: part[key], ...props });
      node.addEventListener("input", () => { part[key] = node.value; update(`part-${part.id}-${key}`); });
      return node;
    };
    const notes = textField("notes", { placeholder: "Note" });
    const amount = textField("amount", { id: `part-${part.id}-amount`, inputmode: "decimal", placeholder: "$0.00", className: "part-amount" });
    amount.addEventListener("blur", () => {
      const cents = parseCents(part.amount);
      if (cents != null) { part.amount = money(cents); update(); }
    });
    const remove = el("button", { type: "button", className: "link destructive", onClick: () => {
      const left = draft.splits.filter((p) => p !== part);
      // A single part isn't a split; it becomes the transaction's category.
      if (left.length === 1) stopSplitting(left[0]); else setParts(left);
    } }, "Remove");
    const title = el("span", { className: "form-label" });
    const node = el("div", { className: "form-row", role: "group" }, title,
      el("div", { className: "form-control" }, picker.node, el("div", { className: "part-fields" }, notes, amount, remove)));
    return { node, amount, picker, number: (n) => {
      title.textContent = `Part ${n}`;
      node.setAttribute("aria-label", `Part ${n}`);
      picker.input.setAttribute("aria-label", `Part ${n} category`);
      notes.setAttribute("aria-label", `Part ${n} note`);
      amount.setAttribute("aria-label", `Part ${n} amount`);
      remove.setAttribute("aria-label", `Remove part ${n}`);
    } };
  }
  function showParts(typing) {
    draft.splits.forEach((part, i) => {
      if (!partNodes.has(part.id)) partNodes.set(part.id, partNode(part));
      const { node, amount, number } = partNodes.get(part.id);
      number(i + 1);
      if (typing !== `part-${part.id}-amount` && amount.value !== part.amount) amount.value = part.amount;
      // Moving a field on the page would take the keyboard from it.
      if (partList.children[i] !== node) partList.insertBefore(node, partList.children[i] ?? null);
    });
    while (partList.children.length > draft.splits.length) partList.lastChild.remove();
  }
  function stopSplitting(part) {
    draft.categoryID = part?.categoryID ?? draft.categoryID;
    mainCategory.refresh();
    setParts([]);
  }
  function showSplitTotal(problem) {
    const isSplit = draft.splits.length > 0;
    startSplit.hidden = isSplit;
    for (const node of [partList, splitButtons, splitTotal]) node.hidden = !isSplit;
    const left = unassignedCents(draft);
    fillLast.hidden = left <= 0;
    fillLast.textContent = `Put ${money(left)} in the Last Part`;
    splitTotal.classList.toggle("field-error", Boolean(problem) || left < 0);
    splitTotal.textContent = left > 0 ? `${money(left)} still to assign. The parts need to add up to the amount.`
      : left < 0 ? `The parts are ${money(-left)} more than the amount. They need to add up to it.`
      : problem ?? `The parts add up to ${money(parseCents(draft.amount) ?? 0)}. Reports count each part in its own category.`;
  }
  const linkButton = (title, onClick, className = "link") => el("button", { type: "button", className, onClick }, title);
  const partList = el("div", { className: "parts" });
  const fillLast = linkButton("", () => {
    const last = draft.splits.at(-1);
    last.amount = money((parseCents(last.amount) ?? 0) + unassignedCents(draft));
    update();
  });
  const splitButtons = el("div", { className: "split-buttons" },
    linkButton("Add Part", () => {
      const left = unassignedCents(draft);
      const part = newPart(null, left > 0 ? money(left) : "");
      setParts([...draft.splits, part]);
      partNodes.get(part.id).picker.input.focus();
    }),
    fillLast,
    linkButton("Don’t Split", () => { stopSplitting(draft.splits[0]); startSplit.focus(); }, "link destructive"));
  const splitTotal = el("p", { className: "caption form-note", id: "split-total", role: "status" });
  const startSplit = linkButton("Split Across Categories", () => {
    setParts([newPart(draft.categoryID, draft.amount), newPart()]);
    partNodes.get(draft.splits[draft.categoryID ? 1 : 0].id).picker.input.focus();
  });
  const splitGroup = el("div", { className: "form-group split-group" }, startSplit, partList, splitButtons, splitTotal);

  const payeeRow = row("payee", "To/From", payeeField.node, message("payee"));
  const categoryRow = row("category", "Category", mainCategory.node);
  const payeeGroup = el("div", { className: "form-group" }, payeeRow, categoryRow);

  const checkRow = row("checkNumber", "Check Number", input("checkNumber", { type: "text", inputmode: "numeric" }));
  const failure = el("p", { className: "error", role: "alert", hidden: true });
  const saveButton = el("button", { type: "submit" }, "Save");
  const cancelButton = el("button", { type: "button", className: "secondary", onClick: () => dialog.close() }, "Cancel");

  const deleteButton = original && el("button", { type: "button", id: "delete-transaction", className: "secondary destructive", onClick: () => {
    if (isSaving) return;
    if (transaction.peer) return askWhichSide();
    const name = original.payee ? `“${original.payee}” for ${original.amount}` : `The transaction for ${original.amount}`;
    if (confirm(`Delete this transaction?\n\n${name} will be deleted from the app on all your devices too. Undo can bring it back until you close this page.`)) {
      finish(deleteButton, "Deleting…", onDelete);
    }
  } }, "Delete");

  /// Deleting a transfer can take the other side with it or leave it, like in the app.
  function askWhichSide() {
    const answer = (bothSides) => () => { choices.close(); finish(deleteButton, "Deleting…", () => onDelete({ bothSides })); };
    const choices = el("dialog", { className: "editor choices", "aria-labelledby": "delete-title" },
      el("h2", { id: "delete-title" }, "Delete this transfer?"),
      el("p", {}, `${original.amount} between ${transaction.account.title} and ${transaction.peer.account.title}. It will be deleted from the app on all your devices too. Undo can bring it back until you close this page.`),
      el("button", { type: "button", id: "delete-both", className: "secondary destructive", onClick: answer(true) }, "Delete Both Sides"),
      el("button", { type: "button", id: "delete-one", className: "secondary destructive", onClick: answer(false) }, `Delete Only the ${transaction.account.title} Side`),
      el("button", { type: "button", className: "secondary", autofocus: true, onClick: () => choices.close() }, "Cancel"));
    choices.addEventListener("close", () => choices.remove());
    dialog.append(choices);
    choices.showModal();
  }

  const form = el("form", { noValidate: true },
    el("h2", { id: "new-title" }, original ? "Edit Transaction" : "New Transaction"),
    el("div", { className: "form-group" },
      row("accountID", "Account", choice("accountID", accounts.map((a) => [a.id, a.title])), message("account")),
      row("type", "Type", choice("type", Object.entries(transactionTypes))),
      el("div", { className: "form-row" }, el("span", { className: "form-label" }, "Direction"), el("div", { className: "form-control" }, directions)),
      row("amount", "Amount", amountField, message("amount")),
      row("date", "Date", input("date", { type: "date" }), message("date"))),
    transferGroup,
    payeeGroup,
    splitGroup,
    el("div", { className: "form-group" },
      checkRow,
      row("notes", "Notes", input("notes", { type: "text" })),
      row("isCleared", "Cleared", check("isCleared")),
      row("isVerified", "Amount Verified", check("isVerified"))),
    failure,
    el("div", { className: "form-buttons" }, deleteButton, cancelButton, saveButton));

  /// Saves or deletes with the form waiting, then closes it or shows what went wrong.
  async function finish(button, busyTitle, work) {
    const title = button.textContent;
    isSaving = true;
    failure.hidden = true;
    button.textContent = busyTitle;
    for (const control of form.elements) control.disabled = true;
    const text = await work();
    if (!text) return dialog.close();
    isSaving = false;
    button.textContent = title;
    for (const control of form.elements) control.disabled = false;
    update();
    failure.textContent = text;
    failure.hidden = false;
    failure.scrollIntoView({ block: "nearest" });
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isSaving) return;
    for (const picker of [mainCategory, ...draft.splits.map((part) => partNodes.get(part.id).picker)]) picker.leave();
    const found = problems(draft, original);
    showsProblems = true;
    update();
    const first = Object.keys(found)[0];
    if (first === "splits") {
      const part = draft.splits.find((p) => !p.categoryID || parseCents(p.amount) == null) ?? draft.splits.at(-1);
      const { picker, amount } = partNodes.get(part.id);
      return (part.categoryID ? amount : picker.input).focus();
    }
    if (first) return fields[first === "account" ? "accountID" : first].focus();
    finish(saveButton, "Saving…", () => onSave(structuredClone(draft)));
  });

  const dialog = el("dialog", { id: "editor", className: "editor", "aria-labelledby": "new-title" }, form);
  // Escape doesn't throw away what's been filled in without asking, or interrupt a save.
  dialog.addEventListener("cancel", (event) => {
    if (event.target !== dialog) return;
    const hasEntries = original ? !isSameDraft(draft, original)
      : draft.amount.trim() || draft.payee.trim() || draft.notes.trim();
    if (isSaving || (hasEntries && !confirm(original ? "Discard your changes?" : "Discard this transaction?"))) event.preventDefault();
  });
  dialog.addEventListener("close", () => { dialog.remove(); onClose?.(); });
  update();
  mainCategory.refresh();
  document.body.append(dialog);
  dialog.showModal();
  amountField.focus();
}

/// A field for choosing a category: type to filter, or browse them all. `item` is whatever has the
/// `categoryID`: a draft or one of its parts.
export function categoryField({ model, item, id, props = {}, onChange }) {
  const name = () => model.categories.find((c) => c.id === item.categoryID)?.fullName ?? "";
  const choose = (categoryID) => { item.categoryID = categoryID; picker.show(name()); onChange(); };
  const options = (categories) => categories.map((c) => ({ title: c.fullName, id: c.id }));
  const visible = () => visibleCategories(model, item.categoryID);
  const picker = suggestingField({
    input: el("input", { id, type: "text", autocomplete: "off", placeholder: "None", ...props }),
    suggest: (text) => (text.trim() === name() ? [] : options(categorySuggestions(visible(), text))),
    noMatch: (text) => (text.trim() && text.trim() !== name() ? `No category matches “${text.trim()}”` : null),
    browse: { label: "Browse Categories", items: () => [{ title: "None", id: null }, ...options(visible())] },
    onChoose: ({ id }) => choose(id),
    // An exact name chooses that category, an empty field chooses None, and anything else puts
    // back the category that was chosen.
    onLeave: (text) => {
      if (text.trim() === name()) return;
      const query = text.trim().toLowerCase();
      const exact = visible().find((c) => c.fullName.toLowerCase() === query);
      choose(query ? exact?.id ?? item.categoryID : null);
    },
  });
  return { ...picker, name, refresh: () => picker.show(name()) };
}

/// A text field with matches listed below as you type. Arrow keys and Return choose one (Return
/// takes the first), Escape closes the list. `browse` adds a button that lists everything.
export function suggestingField({ input, suggest, onChoose, onLeave, noMatch, browse }) {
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
    input,
    node: el("div", { className: "suggesting" }, el("div", { className: "suggesting-field" }, input, button), list),
    show: (text) => { input.value = text; },
    leave,
  };
}
