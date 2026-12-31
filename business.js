// Business Expense, like the app's: a home-office share of household bills plus business
// expenses and income, month by month for a tax year, with the PDF and CSV exports. Settings
// holds which bills and what percent, for each year.

import { el, amount, money, badge, colors, selectChip, formatDate, download } from "./ui.js";
import { businessReport, businessCSV } from "./calc.js";
import { prettyName } from "./records.js";
import { businessPDF } from "./pdf.js";

export function businessPage({ model, view, setView, planning }) {
  const current = new Date().getFullYear();
  const year = view.year ?? current;
  const report = businessReport(model, year);
  const years = [];
  for (let y = current; y >= 2012; y--) years.push({ value: y, title: String(y) });

  const isSetUp = report.payees.length > 0 || report.homeOfficePercent > 0;
  const button = (title, onClick, props = {}) => el("button", { type: "button", className: "secondary small-button", ...props, onClick }, title);
  const settings = (title, props) => button(title, () => planning.openBusiness(year), { id: "business-settings", ...props });

  const page = el("div", { className: "report" },
    el("div", { className: "toolbar" },
      selectChip("Year", years, year, (value) => setView({ year: Number(value) }, { keepScroll: true })),
      isSetUp ? el("div", { className: "toolbar toolbar-end" }, settings("Settings"),
        button("Export PDF", () => download(`Business Expense ${year}.pdf`, businessPDF(report), "application/pdf"), { id: "export-pdf" }),
        button("Export CSV", () => download(`Business Expense ${year}.csv`, businessCSV(report)), { id: "export-csv" })) : null));

  if (!isSetUp) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, `${year} Isn’t Set Up`),
      el("p", {}, "Choose the household bills your home office shares and the percentage of the home used for business."), settings("Set Up", { className: "small-button" })));
    return page;
  }
  page.append(summaryCard(report));
  page.append(el("div", { className: "wide-table" }, monthGrid(report)));
  page.append(el("div", { className: "narrow-list" }, report.months.map((m) => monthCard(m, report.payees))));
  return page;
}

function summaryCard(report) {
  const tile = (label, cents, prominent) => el("div", { className: `stat ${prominent ? "prominent" : ""}` }, el("div", { className: "stat-label" }, label), amount(cents, "stat-value"));
  return el("section", { className: "card", style: `--tint: ${colors.business}` },
    el("header", { className: "card-header" }, badge("briefcase", colors.business), el("h3", {}, `${report.year} Summary`)),
    el("div", { className: "stats" },
      tile("Shared Bills", report.billsTotalCents),
      tile("Home Office", report.homeOfficeCents),
      tile("Business Expenses", report.businessExpenseCents),
      tile("Business Income", report.businessIncomeCents),
      tile("Net", report.netCents, true)),
    el("p", { className: "caption" }, `Home office is ${(report.homeOfficePercent * 100).toFixed(2)}% of ${report.payees.join(", ")}.`));
}

/// Month rows with one column per shared bill, like the sheet.
function monthGrid(report) {
  const headers = [...report.payees, "Bills Total", "Home Office", "Business::Expense", "Total Expenses", "Business::Income", "Monthly Total", "Running Total"];
  const cell = (cents, className = "") => el("td", { className: `number ${className}` }, money(cents));
  return el("div", { className: "card table-card business-card" }, el("div", { className: "scroll-x" },
    el("table", { className: "detail-table business-table" },
      el("thead", {}, el("tr", {}, el("th", {}, "Month"), headers.map((h) => el("th", { className: "number" }, prettyName(h))))),
      el("tbody", {}, report.months.map((m) => el("tr", {},
        el("td", {}, formatDate(m.date, { month: "long" })),
        report.payees.map((p) => cell(m.bills.get(p) ?? 0)),
        cell(m.billsTotalCents), cell(m.homeOfficeCents), cell(m.businessExpenseCents),
        cell(m.totalExpensesCents, "medium"), cell(m.businessIncomeCents),
        el("td", { className: "number" }, amount(m.netCents)),
        el("td", { className: "number" }, amount(m.runningTotalCents))))),
      el("tfoot", {}, el("tr", {},
        el("th", {}, `Total ${report.year}`),
        report.payees.map((p) => el("th", { className: "number" }, money(report.months.reduce((s, m) => s + (m.bills.get(p) ?? 0), 0)))),
        el("th", { className: "number" }, money(report.billsTotalCents)),
        el("th", { className: "number" }, money(report.homeOfficeCents)),
        el("th", { className: "number" }, money(report.businessExpenseCents)),
        el("th", { className: "number" }, money(report.totalExpensesCents)),
        el("th", { className: "number" }, money(report.businessIncomeCents)),
        el("th", { className: "number" }, amount(report.netCents)),
        el("th", {}))))));
}

function monthCard(month, payees) {
  const row = (label, value, className = "muted") => el("div", { className: "labeled-row" }, el("span", { className }, label), value);
  return el("section", { className: "card" },
    el("h3", {}, formatDate(month.date, { month: "long" })),
    payees.map((p) => row(p, el("span", { className: "amount" }, money(month.bills.get(p) ?? 0)))),
    el("div", { className: "rule" }),
    row("Home Office", el("span", { className: "amount" }, money(month.homeOfficeCents)), ""),
    row("Business Expense", el("span", { className: "amount" }, money(month.businessExpenseCents)), ""),
    row("Business Income", el("span", { className: "amount" }, money(month.businessIncomeCents)), ""),
    row("Monthly Total", amount(month.netCents, "strong"), "strong"),
    row("Running Total", amount(month.runningTotalCents)));
}
