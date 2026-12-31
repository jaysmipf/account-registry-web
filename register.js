// Registers: All Transactions, or one account's with running balances (the app's
// RegisterScreen), with the same search and cleared filter. Manual accounts (investments and
// loans) show their balance updates instead.

import { el, exactAmount as amount, exactMoney as money, plainMoney, icon, badge, colors, kindIcons, shortDate } from "./ui.js";
import { registerRows, rowMatches, predictManual } from "./calc.js";
import { kinds, prettyName, transactionTypes } from "./records.js";

const pageSize = 200;

const clearedFilters = [
  { key: "all", title: "All" },
  { key: "cleared", title: "Cleared" },
  { key: "notCleared", title: "Not Cleared" },
];

/// The register's rows are worked out once per account and kept until the data changes.
const cache = new WeakMap();

export function registerPage({ model, account, view, setView, editing, managing }) {
  if (account?.isManual) return manualAccountPage(model, account, managing);

  let byAccount = cache.get(model);
  if (!byAccount) cache.set(model, byAccount = new Map());
  const key = account?.id ?? "all";
  if (!byAccount.has(key)) byAccount.set(key, registerRows(model, account));
  const rows = byAccount.get(key);

  const query = (view.search ?? "").trim();
  const filter = view.cleared ?? "all";
  const visible = rows.filter((row) =>
    (filter === "all" || (filter === "cleared") === row.isCleared) && (!query || rowMatches(row, query, plainMoney)));
  const limit = view.limit ?? pageSize;

  const page = el("div", { className: "register" });
  page.append(summaryBar(model, account, rows, managing));

  const search = el("input", {
    type: "search", placeholder: "Search To/From, category, notes, or amount", value: view.search ?? "",
    "aria-label": "Search transactions",
  });
  // Typing filters as you go, keeping the cursor in the search field.
  search.addEventListener("input", () => setView({ search: search.value, limit: pageSize }, { keepFocus: "register-search" }));
  search.id = "register-search";
  page.append(el("div", { className: "toolbar" },
    el("label", { className: "search" }, icon("search"), search),
    el("div", { className: "segmented", role: "group", "aria-label": "Cleared status" }, clearedFilters.map((f) =>
      el("button", { type: "button", className: f.key === filter ? "selected" : "", "aria-pressed": String(f.key === filter), onClick: () => setView({ cleared: f.key, limit: pageSize }) }, f.title)))));

  if (visible.length === 0) {
    page.append(el("div", { className: "card empty" }, rows.length === 0 ? "No transactions yet." : "No transactions match."));
    return page;
  }

  const showAccount = !account;
  const table = el("table", { className: `register-table ${showAccount ? "with-account" : "with-balance"}` },
    el("thead", {}, el("tr", {},
      el("th", { className: "status" }, el("span", { className: "visually-hidden" }, "Cleared")),
      el("th", { className: "date" }, "Date"),
      el("th", {}, "To/From"),
      el("th", { className: "category" }, "Category"),
      showAccount ? el("th", { className: "account" }, "Account") : null,
      el("th", { className: "number" }, "Amount"),
      showAccount ? null : el("th", { className: "number balance" }, "Balance"))),
    el("tbody", {}, visible.slice(0, limit).map((row) => rowElement(row, showAccount, editing))));
  page.append(el("div", { className: "card table-card" }, table));

  page.append(el("div", { className: "table-footer" },
    el("span", { className: "caption" }, `${Math.min(limit, visible.length).toLocaleString()} of ${visible.length.toLocaleString()} transactions`),
    visible.length > limit ? el("button", { type: "button", className: "secondary", onClick: () => setView({ limit: limit + pageSize * 5 }, { keepScroll: true }) }, "Show More") : null));
  return page;
}

function rowElement(row, showAccount, editing) {
  const status = row.isCleared ? ["check", "cleared", "Cleared"] : row.isPending ? ["clock", "pending", "Pending"] : ["circle", "", "Not cleared"];
  const name = row.payee ? prettyName(row.payee) : transactionTypes[row.type] ?? "";
  const isSaving = editing.isSaving(row.id);
  const details = [
    row.checkNumber ? `Check ${row.checkNumber}` : null,
    row.notes || null,
  ].filter(Boolean).join(" · ");
  // On narrow screens the date, account, and category move under the name.
  const narrow = [shortDate(row.date), showAccount ? row.accountName : null, row.category || null].filter(Boolean).join(" · ");
  // Clicking anywhere on the row opens it, except its buttons or while selecting text to copy.
  const open = () => { if (!isSaving) editing.open(row.transaction); };
  const onClick = (event) => { if (!event.target.closest("button") && !String(getSelection())) open(); };
  return el("tr", { className: row.isPending ? "future" : "", onClick },
    el("td", { className: `status ${status[1]}` }, el("button", {
      type: "button", id: `cleared-${row.id}`, className: "row-button", "aria-pressed": String(row.isCleared), disabled: isSaving,
      title: `${status[2]}. Click to mark ${row.isCleared ? "not cleared" : "cleared"}.`, "aria-label": `Cleared: ${name}, ${money(row.amountCents)}`,
      onClick: () => editing.setCleared(row.transaction, !row.isCleared),
    }, icon(status[0]))),
    el("td", { className: "date" }, shortDate(row.date)),
    el("td", { className: "payee" },
      el("div", { className: "payee-name" }, row.isLinked ? el("span", { title: "Transfer" }, icon("transfer", "icon inline")) : null,
        el("button", { type: "button", id: `open-${row.id}`, className: "payee-button", title: "Edit", "aria-haspopup": "dialog", onClick: open }, name || "No name")),
      details ? el("div", { className: "caption" }, details) : null,
      el("div", { className: "caption narrow-only" }, narrow)),
    el("td", { className: "category" }, row.category),
    showAccount ? el("td", { className: "account" }, row.accountName) : null,
    el("td", { className: "number" }, el("div", { className: "amount-cell" }, verifyButton(row, name, isSaving, editing), amount(row.amountCents)),
      !showAccount ? el("div", { className: "caption narrow-only" }, money(row.balanceCents)) : null),
    showAccount ? null : el("td", { className: "number balance" }, amount(row.balanceCents)));
}

/// The app's orange mark beside an amount that needs checking; click it once the amount is right.
/// Uncleared transactions that are fine have a faint one, to flag the amount to check later.
function verifyButton(row, name, isSaving, editing) {
  if (!row.needsReview && row.isCleared) return null;
  return el("button", {
    type: "button", id: `verified-${row.id}`, className: `row-button verify ${row.needsReview ? "needed" : ""}`, disabled: isSaving,
    "aria-pressed": String(!row.needsReview), "aria-label": `Amount verified: ${name}, ${money(row.amountCents)}`,
    title: row.needsReview ? "Amount not verified. Click to mark it verified." : "Flag this amount to check later.",
    onClick: () => editing.setVerified(row.transaction, row.needsReview),
  }, icon("flagged"));
}

function summaryBar(model, account, rows, managing) {
  const clearedCount = rows.filter((r) => r.isCleared).length;
  const pendingCount = rows.length - clearedCount;
  if (!account) {
    return el("div", { className: "summary-bar" },
      summaryItem("Transactions", rows.length.toLocaleString()),
      summaryItem("Not Cleared", pendingCount.toLocaleString()),
      summaryItem("Accounts", model.registerAccounts.length.toLocaleString()));
  }
  const balance = model.balance(account);
  return el("div", { className: "summary-bar" },
    el("div", { className: "summary-title" }, badge(kindIcons[account.kind], colors[groupOf(account)]),
      el("div", {}, el("div", { className: "caption" }, [kinds[account.kind]?.title, account.institution].filter(Boolean).join(" · ")),
        account.isClosed ? el("div", { className: "caption" }, "Closed") : null)),
    summaryItem("Cleared Balance", amount(balance.cleared)),
    summaryItem("Expected Balance", amount(balance.expected)),
    summaryItem("Not Cleared", pendingCount.toLocaleString()),
    editAccount(account, managing));
}

const editAccount = (account, managing) =>
  el("button", { type: "button", id: `item-open-${account.id}`, className: "secondary small-button", "aria-haspopup": "dialog", onClick: () => managing.openAccount(account) }, "Edit Account");

const summaryItem = (label, value) => el("div", { className: "summary-item" }, el("div", { className: "caption" }, label), el("div", { className: "summary-value" }, value));

const groupOf = (account) => ({ checking: "cash", savings: "cash", credit: "credit", investment: "investments" }[account.kind] ?? "loans");

/// An investment or loan updated by hand: its balance updates, newest first, and the estimate
/// for today from their trend.
function manualAccountPage(model, account, managing) {
  const balance = model.balance(account);
  const prediction = predictManual(account.snapshots);
  const snapshots = [...account.snapshots].sort((a, b) => b.date - a.date);
  return el("div", { className: "register" },
    el("div", { className: "summary-bar" },
      el("div", { className: "summary-title" }, badge(kindIcons[account.kind], colors[groupOf(account)]),
        el("div", { className: "caption" }, [kinds[account.kind]?.title, account.institution].filter(Boolean).join(" · "))),
      summaryItem("Last Update", amount(balance.cleared)),
      summaryItem("Estimated Today", amount(balance.expected)),
      prediction?.monthlyChangeCents ? summaryItem("Trend per Month", amount(prediction.monthlyChangeCents)) : null,
      editAccount(account, managing),
      el("button", { type: "button", id: "update-balance", className: "small-button", "aria-haspopup": "dialog", onClick: () => managing.updateBalance(account) }, "Update Balance")),
    snapshots.length === 0
      ? el("div", { className: "card empty" }, "No balance updates yet.")
      : el("div", { className: "card table-card" }, el("table", { className: "register-table updates" },
        el("thead", {}, el("tr", {}, el("th", {}, "Date"), el("th", { className: "number" }, "Balance"), el("th", { className: "number" }, "Change"),
          el("th", { className: "row-action" }, el("span", { className: "visually-hidden" }, "Delete")))),
        el("tbody", {}, snapshots.map((s, i) => {
          const previous = snapshots[i + 1];
          return el("tr", {}, el("td", {}, shortDate(s.date)), el("td", { className: "number" }, amount(s.cents)),
            el("td", { className: "number" }, previous ? amount(s.cents - previous.cents) : el("span", { className: "muted" }, "—")),
            el("td", { className: "row-action" }, el("button", {
              type: "button", id: `delete-update-${s.id}`, className: "link destructive", disabled: managing.isSaving(s.id),
              "aria-label": `Delete the update for ${shortDate(s.date)}`, onClick: () => managing.deleteUpdate(account, s),
            }, "Delete")));
        })))));
}
