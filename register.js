// Registers: All Transactions, or one account's with running balances (the app's
// RegisterScreen), with the same search and cleared filter. Manual accounts (investments and
// loans) show their balance updates instead.

import { el, amount, money, icon, badge, colors, kindIcons, shortDate } from "./ui.js";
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

export function registerPage({ model, account, view, setView }) {
  if (account?.isManual) return manualAccountPage(model, account);

  let byAccount = cache.get(model);
  if (!byAccount) cache.set(model, byAccount = new Map());
  const key = account?.id ?? "all";
  if (!byAccount.has(key)) byAccount.set(key, registerRows(model, account));
  const rows = byAccount.get(key);

  const query = (view.search ?? "").trim();
  const filter = view.cleared ?? "all";
  const visible = rows.filter((row) =>
    (filter === "all" || (filter === "cleared") === row.isCleared) && (!query || rowMatches(row, query, money)));
  const limit = view.limit ?? pageSize;

  const page = el("div", { className: "register" });
  page.append(summaryBar(model, account, rows));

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
    el("tbody", {}, visible.slice(0, limit).map((row) => rowElement(row, showAccount))));
  page.append(el("div", { className: "card table-card" }, table));

  page.append(el("div", { className: "table-footer" },
    el("span", { className: "caption" }, `${Math.min(limit, visible.length).toLocaleString()} of ${visible.length.toLocaleString()} transactions`),
    visible.length > limit ? el("button", { type: "button", className: "secondary", onClick: () => setView({ limit: limit + pageSize * 5 }, { keepScroll: true }) }, "Show More") : null));
  return page;
}

function rowElement(row, showAccount) {
  const status = row.isCleared ? ["check", "cleared", "Cleared"] : row.isPending ? ["clock", "pending", "Pending"] : ["circle", "", "Not cleared"];
  const name = row.payee ? prettyName(row.payee) : transactionTypes[row.type] ?? "";
  const details = [
    row.checkNumber ? `Check ${row.checkNumber}` : null,
    row.notes || null,
  ].filter(Boolean).join(" · ");
  // On narrow screens the date, account, and category move under the name.
  const narrow = [shortDate(row.date), showAccount ? row.accountName : null, row.category || null].filter(Boolean).join(" · ");
  return el("tr", { className: row.isPending ? "future" : "" },
    el("td", { className: `status ${status[1]}`, title: status[2] }, icon(status[0]), el("span", { className: "visually-hidden" }, status[2])),
    el("td", { className: "date" }, shortDate(row.date)),
    el("td", { className: "payee" },
      el("div", { className: "payee-name" }, row.isLinked ? el("span", { title: "Transfer" }, icon("transfer", "icon inline")) : null, name,
        row.needsReview ? el("span", { className: "verify", title: "Added by a recurring item; the amount is an estimate until verified" }, "Verify") : null),
      details ? el("div", { className: "caption" }, details) : null,
      el("div", { className: "caption narrow-only" }, narrow)),
    el("td", { className: "category" }, row.category),
    showAccount ? el("td", { className: "account" }, row.accountName) : null,
    el("td", { className: "number" }, amount(row.amountCents),
      !showAccount ? el("div", { className: "caption narrow-only" }, money(row.balanceCents)) : null),
    showAccount ? null : el("td", { className: "number balance" }, amount(row.balanceCents)));
}

function summaryBar(model, account, rows) {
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
    summaryItem("Not Cleared", pendingCount.toLocaleString()));
}

const summaryItem = (label, value) => el("div", { className: "summary-item" }, el("div", { className: "caption" }, label), el("div", { className: "summary-value" }, value));

const groupOf = (account) => ({ checking: "cash", savings: "cash", credit: "credit", investment: "investments" }[account.kind] ?? "loans");

/// An investment or loan updated by hand: its balance updates, newest first, and the estimate
/// for today from their trend.
function manualAccountPage(model, account) {
  const balance = model.balance(account);
  const prediction = predictManual(account.snapshots);
  const snapshots = [...account.snapshots].sort((a, b) => b.date - a.date);
  return el("div", { className: "register" },
    el("div", { className: "summary-bar" },
      el("div", { className: "summary-title" }, badge(kindIcons[account.kind], colors[groupOf(account)]),
        el("div", { className: "caption" }, [kinds[account.kind]?.title, account.institution].filter(Boolean).join(" · "))),
      summaryItem("Last Update", amount(balance.cleared)),
      summaryItem("Estimated Today", amount(balance.expected)),
      prediction?.monthlyChangeCents ? summaryItem("Trend per Month", amount(prediction.monthlyChangeCents)) : null),
    snapshots.length === 0
      ? el("div", { className: "card empty" }, "No balance updates yet.")
      : el("div", { className: "card table-card" }, el("table", { className: "register-table" },
        el("thead", {}, el("tr", {}, el("th", {}, "Date"), el("th", { className: "number" }, "Balance"), el("th", { className: "number" }, "Change"))),
        el("tbody", {}, snapshots.map((s, i) => {
          const previous = snapshots[i + 1];
          return el("tr", {}, el("td", {}, shortDate(s.date)), el("td", { className: "number" }, amount(s.cents)),
            el("td", { className: "number" }, previous ? amount(s.cents - previous.cents) : el("span", { className: "muted" }, "—")));
        })))));
}
