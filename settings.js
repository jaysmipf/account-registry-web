// Settings, with the app's sections and names where the website has the same thing. Choices are
// shared with the app through iCloud (settingsync.js), except Hide Balances.

import { el, icon, amount, download } from "./ui.js";
import { appearances, accents, cardTints, negativeStyles } from "./style.js";
import { transactionsCSV } from "./calc.js";
import { dayKey } from "./dates.js";

/// `sections` are the sidebar's Plan and Reports; `changes` are the ones Undo can put back,
/// newest last.
export function settingsPage({ model, prefs, setPref, sections, changes, undo, isUndoing, syncStatus }) {
  const row = (id, iconName, title, control) => el("div", { className: "setting-row" },
    el("label", { for: id }, el("span", { className: "nav-icon" }, icon(iconName)), title), control);
  const toggle = (key, iconName, title) => row(`set-${key}`, iconName, title, el("input", {
    type: "checkbox", role: "switch", className: "switch", id: `set-${key}`, checked: prefs[key], onChange: (e) => setPref(key, e.target.checked),
  }));
  const optionList = (options, value) => options.map(([key, title]) => el("option", { value: key, selected: key === value }, title));
  const choice = (key, iconName, title, options) => row(`set-${key}`, iconName, title,
    el("select", { id: `set-${key}`, onChange: (e) => setPref(key, e.target.value) }, optionList(options, prefs[key])));
  const section = (title, footer, ...rows) => el("section", { className: "list-section", "aria-label": title },
    el("div", { className: "list-header" }, el("h3", {}, title)),
    el("div", { className: "form-group" }, rows),
    footer ? el("p", { className: "caption setting-note" }, footer) : null);
  const count = (iconName, title, number) => el("div", { className: "setting-row" },
    el("span", { className: "setting-title" }, el("span", { className: "nav-icon" }, icon(iconName)), title), el("span", { className: "muted" }, number.toLocaleString()));

  const hidden = new Set(prefs.sidebarHidden);
  const sidebarRow = ([key, title, iconName]) => row(`shows-${key}`, iconName, title, el("input", {
    type: "checkbox", role: "switch", className: "switch", id: `shows-${key}`, checked: !hidden.has(key),
    onChange: (e) => setPref("sidebarHidden", e.target.checked ? prefs.sidebarHidden.filter((k) => k !== key) : [...prefs.sidebarHidden, key]),
  }));

  const startScreen = row("set-startScreen", "loans", "Start Screen",
    el("select", { id: "set-startScreen", onChange: (e) => setPref("startScreen", e.target.value) },
      optionList([["dashboard", "Dashboard"], ["allTransactions", "All Transactions"], ["budget", "Budget"], ["forecast", "Balance Forecast"]], prefs.startScreen),
      el("optgroup", { label: "Registers" }, optionList(model.registerAccounts.map((a) => [`account:${a.startID}`, a.title]), prefs.startScreen))));

  // A sample of the current choices: the hero's fill, a balance, and a negative amount.
  const preview = el("div", { className: "style-preview", "aria-hidden": "true" },
    el("div", { className: "hero" }, el("div", { className: "hero-label" }, "Preview"), el("div", { className: "hero-number" }, amount(371_222_85))),
    el("div", { className: "card", style: "--tint: var(--accent)" }, amount(2_662_04), amount(-1_234_56)));

  const changeRows = [...changes].reverse().map((entry, i) => el("div", { className: "setting-row" },
    el("div", { className: "setting-title" }, el("div", {}, el("div", {}, entry.payee || "Transfer"),
      el("div", { className: "caption" }, `${entry.label} · ${entry.time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`))),
    el("button", { type: "button", className: "secondary small-button", id: `undo-change-${i}`, disabled: isUndoing, "aria-label": `Undo ${entry.label}, ${entry.payee || "Transfer"}`, onClick: () => undo(entry) }, "Undo")));

  return el("div", { className: "settings" },
    el("p", { className: "muted" }, "Your choices are the same here, in the app, and on your other devices when the app’s iCloud Sync is on. They’re yours alone, not the household’s. Hide Balances stays in this browser."),
    el("p", { id: "settings-status", className: "caption", role: "status", hidden: !syncStatus }, syncStatus),
    section("Style", "Card Tint sets how much of each card’s color shows across its top. Compact Rows fits more transactions and accounts on screen.",
      preview,
      choice("appearance", "contrast", "Appearance", appearances),
      choice("accent", "palette", "Accent Color", accents),
      toggle("gradients", "gradient", "Gradients"),
      choice("cardTint", "barAxis", "Card Tint", cardTints),
      toggle("compactRows", "list", "Compact Rows")),
    section("Amounts", "With Show Cents off, the Dashboard, sidebar, and reports show whole dollars; registers always show cents. Hide Balances covers amounts until you choose Show Amounts at the top of the page, and covers them again when you leave the page. Opening a transaction to edit it always shows its amount.",
      choice("negativeStyle", "transfer", "Negative Amounts", negativeStyles),
      toggle("showsCents", "savings", "Show Cents"),
      toggle("hidesBalances", "eyeSlash", "Hide Balances")),
    ...sections.map(({ title, entries }, i) => section(`Sidebar: ${title}`,
      i === sections.length - 1 ? "Hiding a screen only removes it from the sidebar; nothing is deleted. When every screen in a section is off, the section goes too." : null,
      ...entries.map(sidebarRow))),
    section("Display", null,
      toggle("showsClosedAccounts", "briefcase", "Show Closed Accounts"),
      toggle("hideZeroCards", "credit", "Hide $0 Credit Cards"),
      toggle("sidebarHidesZeroCards", "credit", "Hide $0 Credit Cards in the Sidebar"),
      startScreen),
    section("Data", "The export has every transaction in the sheet’s column layout, the same as the app’s. It’s saved to this computer’s downloads.",
      count("cash", "Accounts", model.accounts.length),
      count("tag", "Categories", model.categories.length),
      count("list", "Transactions", model.transactions.length),
      el("div", { className: "setting-row" }, el("button", {
        type: "button", id: "export-transactions", className: "link",
        onClick: () => download(`Account Registry Transactions ${dayKey(new Date())}.csv`, transactionsCSV(model)),
      }, "Export All Transactions (CSV)"))),
    section("Recent Changes", changeRows.length
      ? "Changes made on this website since you signed in, newest first. The list is cleared when you close or reload the page. The app’s own Recent Changes lists what was changed in the app."
      : null,
      ...(changeRows.length ? changeRows : [el("p", { className: "muted setting-empty" }, "Changes you make to transactions, accounts, categories, and balances here are listed until you close the page, so you can undo them.")])));
}
