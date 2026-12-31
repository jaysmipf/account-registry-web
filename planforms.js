// The forms for recurring items, savings goals, upcoming events, and the Business Expense
// settings, laid out like the app's RecurringEditorView, GoalEditorView, GoalAdjustView,
// EventEditorView, and BusinessSettingsView. Their rules are in planitems.js.

import { goalProgress, recurringName } from "./calc.js";
import { dayKey, today } from "./dates.js";
import { applyPayee, directionFor, matchingType, parseDay, payeeIndex, payeeSuggestions } from "./draft.js";
import { suggestingField } from "./editor.js";
import { openForm } from "./itemforms.js";
import { mostTogether, parsePlain, parseRate } from "./items.js";
import { usersOf } from "./edits.js";
import {
  draftEstimate, upcomingPayments, recurringProblems, tooManyPayments, goalSymbols, goalDraft, goalProblems, previewGoal,
  daysIn, eventDraft, eventProblems, businessProblems, showShare, withPayee,
} from "./planitems.js";
import { amountModes, eventKinds, frequencies, transactionTypes } from "./records.js";
import { el, formatDate, icon, plainMoney, shortDate } from "./ui.js";

const undoNote = "It will be deleted from the app on all your devices too. Undo can bring it back until you close this page.";
const titles = (accounts) => Object.fromEntries(accounts.map((a) => [a.id, a.title]));
/// Accounts to choose from, with the one it's in already even if that's closed now.
const including = (accounts, current) => (current && !accounts.includes(current) ? [current, ...accounts] : accounts);

// MARK: Recurring items

export function openRecurringForm({ model, item, was, onSave, onDelete, onClose }) {
  const payees = payeeIndex(model);
  const estimateNote = el("p", { className: "caption", role: "status" });
  const scheduleCount = el("span", { className: "muted" });
  const scheduleRows = el("div", {});
  const clearButton = el("button", { type: "button", id: "clear-scheduled", className: "link destructive" }, "Clear Scheduled Amounts");
  const rowsByDay = new Map();
  let form;
  /// The amount typed for Fixed, put back when switching away from an estimate.
  let fixedAmount = null;
  let lastMode = was.amountMode;
  let days = [];

  function estimate(draft) {
    const { cents, note } = draftEstimate(model, draft, item);
    estimateNote.textContent = note ?? "For bills that change, like water or electric, “Average of Last 3” and “Most Recent” use your cleared payments. The amount above is used until there’s history.";
    if (cents == null) return;
    draft.amount = plainMoney(Math.abs(cents));
    draft.direction = cents < 0 ? "out" : "in";
    draft.type = matchingType(draft.type, draft.direction);
  }

  function showSchedule(draft) {
    days = upcomingPayments(model, draft, was, item);
    const rows = days.map(({ day, isPending }) => {
      if (!rowsByDay.has(day)) {
        const title = formatDate(parseDay(day), { weekday: "short", month: "short", day: "numeric", year: "numeric" });
        const row = form.number(`scheduled-${day}`, [title, isPending ? el("span", { className: "caption in-register" }, "Already in register") : null], parsePlain, plainMoney, { placeholder: "Regular" },
          { get: () => draft.scheduled[day] ?? "", set: (value) => { if (value.trim()) draft.scheduled[day] = value; else delete draft.scheduled[day]; } });
        row.querySelector("input").value = draft.scheduled[day] ?? "";
        rowsByDay.set(day, row);
      }
      return rowsByDay.get(day);
    });
    // Moving a field on the page would take the keyboard from it.
    if (rows.length !== scheduleRows.children.length || rows.some((row, i) => scheduleRows.children[i] !== row)) scheduleRows.replaceChildren(...rows);
    const count = days.filter(({ day }) => parsePlain(draft.scheduled[day] ?? "")).length;
    scheduleCount.textContent = count === 0 ? "None" : count === 1 ? "1 payment" : `${count} payments`;
    clearButton.hidden = count === 0;
  }

  openForm({
    title: item ? "Edit Recurring Item" : "New Recurring Item",
    draft: structuredClone(was),
    focus: was.isTransfer ? "accountID" : "payee",
    build: (tools) => {
      const { draft, text, number, choice, toggle, segmented, category, payee, group, update } = form = tools;
      const again = () => estimate(draft);
      clearButton.addEventListener("click", () => { draft.scheduled = {}; update(); });
      estimate(draft);
      const choose = (accounts) => ({ "": "Choose…", ...titles(accounts) });
      return [
        group(null, item ? null : "The app adds its payments to your registers the next time it opens. To add the first one now, save, then choose Add Now from the item’s menu.",
          toggle("isTransfer", "Transfer or Card Payment", again),
          choice("accountID", "Account", choose(including(model.registerAccounts, item?.account)), again),
          choice("transferAccountID", "To Account", choose(including(model.openAccounts, item?.transferAccount)), again),
          payee("payee", "To/From", payees, { onChange: again, onChoose: (entry) => {
            applyPayee(draft, entry, Boolean(item));
            if (!item && !draft.accountID && model.registerAccounts.includes(entry.last.account)) draft.accountID = entry.last.account.id;
            again();
          } }),
          choice("type", "Type", Object.fromEntries(Object.entries(transactionTypes).filter(([key]) => key !== "transfer" || was.type === key)),
            (type) => { draft.direction = directionFor(type, draft.direction); }),
          segmented("direction", "Direction", [["out", "Money Out"], ["in", "Money In"]], { onChange: (direction) => { draft.type = matchingType(draft.type, direction); } }),
          category("categoryID", "Category", model)),
        el("div", { className: "form-section" },
          el("div", { className: "form-group" },
            number("amount", "Amount", parsePlain, plainMoney, { placeholder: "$0.00" }),
            choice("amountMode", "Estimate", amountModes, (mode) => {
              if (lastMode === "fixed") fixedAmount = draft.amount;
              if (mode === "fixed" && fixedAmount != null) draft.amount = fixedAmount;
              lastMode = mode;
              again();
            })),
          estimateNote),
        group("Schedule", null,
          choice("frequency", "Repeats", frequencies), text("nextDate", "Next Date", { type: "date" }),
          toggle("hasEndDate", "Ends"), text("endDate", "End Date", { type: "date" }),
          toggle("isActive", "Active"), toggle("remind", "Remind Me")),
        el("div", { className: "form-section" },
          el("details", { className: "form-group scheduled", open: Object.keys(was.scheduled).length > 0 },
            el("summary", {}, el("span", {}, "Scheduled Amounts"), scheduleCount), scheduleRows, clearButton),
          el("p", { className: "caption" }, "For payments that change on a known schedule, like the months after an insurance renewal. Enter amounts for specific payments from the notice; blank ones use the regular amount. Payments already in a register are updated too.")),
        group(null, null, text("notes", "Notes")),
      ];
    },
    refresh: (draft, fields) => {
      // Not on the page yet the first time, so these are found from the fields.
      const row = (key) => fields[key].closest(".form-row");
      row("accountID").querySelector("label").textContent = !draft.isTransfer ? "Account" : draft.direction === "out" ? "From Account" : "To Account";
      row("transferAccountID").querySelector("label").textContent = draft.direction === "out" ? "To Account" : "From Account";
      row("transferAccountID").hidden = !draft.isTransfer;
      for (const key of ["payee", "type", "categoryID"]) row(key).hidden = draft.isTransfer;
      row("endDate").hidden = !draft.hasEndDate;
      showSchedule(draft);
    },
    problems: (draft) => recurringProblems(draft, days),
    onSave,
    onDelete: item && { confirm: (showFailure) => {
      if (usersOf(model.source.records, item.id).length + 1 > mostTogether) return showFailure(tooManyPayments), false;
      return confirm(`Delete ${recurringName(item)}?\n\nPending transactions it already added stay in your registers. ${undoNote}`);
    }, work: onDelete },
    onClose,
  });
}

// MARK: Savings goals

export const goalQuestion = (goal) => `Delete ${goal.name}?\n\nOnly the goal is removed. No money moves and no transactions change. ${undoNote}`;

export function openGoalForm({ model, goal, onSave, onDelete, onClose }) {
  const dateNote = el("p", { className: "caption", role: "status" });
  const was = goalDraft(goal);
  openForm({
    title: goal ? "Edit Goal" : "New Goal",
    draft: goalDraft(goal),
    build: ({ text, number, choice, toggle, segmented, group }) => [
      group(null, null, text("name", "Name", { placeholder: "Property Tax" }),
        segmented("symbolName", "Icon", goalSymbols.map(([symbol, name, title]) => [symbol, icon(name), title]), { className: "icon-choices" })),
      group(null, "Saved So Far is money you’ve already set aside for this. Goals only earmark money; they don’t move it or add transactions.",
        number("target", "Target", parsePlain, plainMoney, { placeholder: "$0.00" }), number("saved", "Saved So Far", parsePlain, plainMoney, { placeholder: "$0.00" })),
      el("div", { className: "form-section" },
        el("div", { className: "form-group" }, toggle("hasDate", "Needed by a Date"), text("targetDate", "Date", { type: "date", min: dayKey(today()) }), toggle("repeatsYearly", "Every Year")),
        dateNote),
      group(null, null, choice("accountID", "Kept In", { "": "Not Specified", ...titles(including(model.openAccounts.filter((a) => a.accountClass === "asset"), goal?.account)) }), text("notes", "Notes")),
    ],
    refresh: (draft, fields) => {
      for (const key of ["targetDate", "repeatsYearly"]) fields[key].closest(".form-row").hidden = !draft.hasDate;
      const preview = previewGoal(draft, goal);
      const monthly = preview.targetDate ? goalProgress(preview).monthlyNeededCents : 0;
      dateNote.textContent = [
        monthly > 0 ? `Set aside ${plainMoney(monthly)} a month to be ready by ${shortDate(preview.targetDate)}.` : null,
        draft.hasDate && draft.repeatsYearly ? "Every Year starts the goal over after it’s paid, for bills like property tax or insurance." : null,
      ].filter(Boolean).join(" ");
    },
    problems: (draft) => goalProblems(draft, was),
    onSave,
    onDelete: goal && { confirm: () => confirm(goalQuestion(goal)), work: onDelete },
    onClose,
  });
}

/// Adding money to a goal, or taking some out.
export function openAdjustForm({ goal, isTakingOut, onSave, onClose }) {
  const monthly = goalProgress(goal).monthlyNeededCents;
  const monthlyRow = monthly > 0 && el("div", { className: "form-row" }, el("button", { type: "button", id: "use-monthly", className: "link" }, `Use This Month’s Amount (${plainMoney(monthly)})`));
  openForm({
    title: goal.name,
    draft: { action: isTakingOut ? "out" : "in", amount: "" },
    focus: "amount",
    saveTitle: (draft) => (draft.action === "out" ? "Take Out" : "Add"),
    build: ({ draft, number, segmented, group, update }) => {
      monthlyRow && monthlyRow.firstChild.addEventListener("click", () => { draft.amount = plainMoney(monthly); update(); });
      return [group(null, `Saved so far: ${plainMoney(goal.savedCents)} of ${plainMoney(goal.targetCents)}.`,
        segmented("action", "Action", [["in", "Add Money"], ["out", "Take Out"]]),
        number("amount", "Amount", parsePlain, plainMoney, { placeholder: "$0.00" }), monthlyRow || null)];
    },
    refresh: (draft) => { if (monthlyRow) monthlyRow.hidden = draft.action === "out"; },
    problems: (draft) => (parsePlain(draft.amount) ? {} : { amount: "Enter an amount above zero, like 100.00." }),
    onSave: (draft) => onSave(parsePlain(draft.amount) * (draft.action === "out" ? -1 : 1)),
    onClose,
  });
}

// MARK: Upcoming events

const monthNames = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, formatDate(new Date(2000, i, 1), { month: "long" })]));

export function openEventForm({ event, onSave, onDelete, onClose }) {
  const yearNote = el("p", { className: "caption" });
  const was = eventDraft(event);
  openForm({
    title: event ? "Edit Event" : "New Event",
    draft: eventDraft(event),
    build: ({ draft, text, choice, toggle, group }) => [
      group(null, null, text("name", "Name", { placeholder: "Alex’s Birthday" }), choice("kind", "Type", Object.fromEntries(Object.entries(eventKinds).map(([key, { title }]) => [key, title])))),
      el("div", { className: "form-section" },
        el("div", { className: "form-group" },
          toggle("includesYear", "Include Year", (isOn) => {
            // Keeps the chosen month and day; starts from this year.
            if (isOn) draft.date = `${today().getFullYear()}-${draft.month.padStart(2, "0")}-${String(Math.min(draft.day, new Date(today().getFullYear(), draft.month, 0).getDate())).padStart(2, "0")}`;
            else if (parseDay(draft.date)) [draft.month, draft.day] = [String(parseDay(draft.date).getMonth() + 1), String(parseDay(draft.date).getDate())];
          }),
          text("date", "Date", { type: "date" }),
          choice("month", "Month", monthNames, () => { draft.day = String(Math.min(draft.day, daysIn(draft.month))); }),
          choice("day", "Day", Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, i + 1])))),
        yearNote),
      group(null, null, toggle("remind", "Remind Me")),
    ],
    refresh: (draft, fields) => {
      fields.date.closest(".form-row").hidden = !draft.includesYear;
      for (const key of ["month", "day"]) fields[key].closest(".form-row").hidden = draft.includesYear;
      for (const option of fields.day.options) option.disabled = option.hidden = Number(option.value) > daysIn(draft.month);
      yearNote.textContent = draft.includesYear ? `Shows the age or number of years on each ${eventKinds[draft.kind]?.title.toLowerCase() ?? "event"}.`
        : "Turn on Include Year when you know it, to show the age or number of years.";
    },
    problems: (draft) => eventProblems(draft, was),
    onSave,
    onDelete: event && { confirm: () => confirm(`Delete ${event.name}?\n\n${undoNote}`), work: onDelete },
    onClose,
  });
}

// MARK: Business Expense settings

export function openBusinessForm({ model, year, was, onSave, onClose }) {
  const index = payeeIndex(model);
  const list = el("div", {});
  const office = el("input", { type: "text", id: "square-feet-office", inputmode: "decimal", autocomplete: "off", placeholder: "0" });
  const home = el("input", { type: "text", id: "square-feet-home", inputmode: "decimal", autocomplete: "off", placeholder: "0" });
  const feet = (input) => Number(input.value.replaceAll(",", "")) || 0;
  const useShare = el("button", { type: "button", id: "use-share", className: "link" });
  const adding = el("input", { type: "text", id: "new-payee", autocomplete: "off", placeholder: "Name of a bill", "aria-label": "Add a Payee" });
  const plainRow = (label, input) => el("div", { className: "form-row" }, el("label", { for: input.id }, label), el("div", { className: "form-control" }, input));

  openForm({
    title: `Business Settings for ${year}`,
    draft: { percent: was.percent, payees: [...was.payees] },
    build: ({ draft, number, group, update, beforeSave }) => {
      const share = () => (feet(home) > 0 && feet(office) > 0 && feet(office) <= feet(home) ? feet(office) / feet(home) : null);
      const showShareButton = () => { useShare.disabled = share() == null; useShare.textContent = `Use ${((share() ?? 0) * 100).toFixed(2)}%`; };
      for (const input of [office, home]) input.addEventListener("input", showShareButton);
      showShareButton();
      useShare.addEventListener("click", () => { draft.percent = showShare(share()); update(); });

      const add = (name) => { draft.payees = withPayee(draft.payees, name); adding.value = ""; adding.dispatchEvent(new Event("input")); update(); };
      // Return adds what was typed, unless it's choosing a suggestion.
      adding.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || adding.hasAttribute("aria-activedescendant")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (adding.value.trim()) add(adding.value);
      });
      const suggesting = suggestingField({ input: adding, suggest: (text) => payeeSuggestions(index, text).map((entry) => ({ title: entry.name })), onChoose: ({ title }) => add(title) });
      suggesting.node.firstChild.append(el("button", { type: "button", id: "add-payee", className: "secondary small-button", onClick: () => add(adding.value) }, "Add"));
      beforeSave(() => { if (adding.value.trim()) add(adding.value); });
      list.addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        draft.payees = draft.payees.filter((name) => name !== button.dataset.payee);
        update();
        adding.focus();
      });
      return [
        group(null, "The share of the home used for business, usually office square feet ÷ home square feet.",
          number("percent", "Home Office", parseRate, showShare, { placeholder: "0.0000%" })),
        group("Calculate from Square Feet", null, plainRow("Office Sq. Ft.", office), plainRow("Home Sq. Ft.", home), el("div", { className: "form-row" }, useShare)),
        group("Shared Bills", "Payments to these payees, from any account, count toward the home-office share. Business::Expense and Business::Income transactions are always included.",
          list, el("div", { className: "form-row" }, el("div", { className: "form-control" }, suggesting.node))),
      ];
    },
    refresh: (draft) => list.replaceChildren(...draft.payees.map((name) => el("div", { className: "form-row payee-row" }, el("span", {}, name),
      el("button", { type: "button", className: "link destructive", "data-payee": name, "aria-label": `Remove ${name}` }, "Remove")))),
    problems: businessProblems,
    onSave,
    onClose,
  });
}
