// Made-up records shaped exactly like the app's iCloud records, for "?sample": trying the site
// and checking its layout without signing in. Every name and amount is invented.

import { addDays, addMonths, noon, startOfMonth, today } from "./dates.js";

export function sampleSources() {
  const records = [];
  let next = 0;
  const add = (type, fields) => {
    const recordName = `sample-${type}-${next++}`;
    const wrapped = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value != null) wrapped[`CD_${key}`] = { value: value instanceof Date ? value.getTime() : value };
    }
    records.push({ recordName, recordType: `CD_${type}`, fields: wrapped });
    return recordName;
  };

  const ledger = add("Ledger", { name: "Sample Household", createdAt: new Date(2024, 0, 1) });
  const account = (name, kind, extra = {}) => add("Account", { ledger, name, kindRaw: kind, ownershipRaw: "personal", ...extra });
  const checking = account("Joint::Checking", "checking", { institution: "Riverbend Bank", ownershipRaw: "joint" });
  const savings = account("Joint::Savings", "savings", { institution: "Riverbend Bank", ownershipRaw: "joint" });
  const visa = account("Everyday Visa", "credit", { institution: "Summit Card", creditLimitCents: 8_000_00, apr: 0.2299, paymentMethodRaw: "payInFull" });
  const rewards = account("Rewards Card", "credit", { institution: "Lakeside Credit", creditLimitCents: 5_000_00, apr: 0.2499, paymentMethodRaw: "percent3" });
  account("Store Card", "credit", { institution: "Maple Store", creditLimitCents: 1_500_00, apr: 0.2899, paymentMethodRaw: "fixedPayment", fixedPaymentCents: 50_00 });
  const retirement = account("Retirement 401(k)", "investment", { isManual: 1, classRaw: "asset" });
  const mortgage = account("Home Mortgage", "mortgage", { isManual: 1, classRaw: "liability", ownershipRaw: "joint", apr: 0.0625, paymentMethodRaw: "fixedPayment", fixedPaymentCents: 1_850_00, monthlyEscrowCents: 450_00 });

  const category = (group, name, kind, budget = 0, excludeFromBudget = 0) =>
    add("BudgetCategory", { ledger, group, name, kindRaw: kind, monthlyBudgetCents: budget, excludeFromBudget });
  const groceries = category("Food", "Groceries", "expense", 900_00);
  const dining = category("Food", "Dining Out", "expense", 300_00);
  const utilities = category("Home", "Utilities", "expense", 350_00);
  const mortgagePayment = category("Home", "Mortgage", "expense", 1_850_00);
  const gas = category("Transportation", "Fuel", "expense", 250_00);
  const streaming = category("Entertainment", "Streaming", "expense", 45_00);
  const salary = category("Income", "Salary", "income", 6_400_00);
  const cardPayment = category("Transfers", "Card Payment", "other", 0, 1);
  const businessExpense = category("Business", "Expense", "expense");
  const businessIncome = category("Business", "Income", "income");
  add("BusinessSetting", { ledger, year: today().getFullYear(), homeOfficePercent: 0.12, payees: "City Power & Water\nLakeview Mortgage" });

  let createdAt = new Date(2025, 0, 1).getTime();
  const transaction = (accountName, date, payee, cents, categoryName, extra = {}) => add("LedgerTransaction", {
    account: accountName, date, payee, amountCents: cents, category: categoryName,
    isCleared: date <= today() ? 1 : 0, typeRaw: cents > 0 ? "deposit" : "debit", createdAt: new Date(createdAt += 60_000), ...extra,
  });

  // A year of history, a little different each month.
  const first = addMonths(startOfMonth(today()), -12);
  const vary = (base, month, spread) => base + Math.round(Math.sin(month * 1.7) * spread);
  for (let m = 0; m <= 12; m++) {
    const month = addMonths(first, m);
    const day = (d) => noon(month.getFullYear(), month.getMonth(), d);
    const inPast = (d) => day(d) <= today();
    if (inPast(1)) transaction(checking, day(1), "Lakeview Mortgage", -1_850_00, mortgagePayment, { typeRaw: "eft" });
    if (inPast(5)) transaction(checking, day(5), "Acme Corp Payroll", 3_200_00, salary);
    if (inPast(20)) transaction(checking, day(20), "Acme Corp Payroll", 3_200_00, salary);
    if (inPast(12)) transaction(checking, day(12), "City Power & Water", -vary(210_00, m, 45_00), utilities, { typeRaw: "eft" });
    for (const [d, store, cents] of [[3, "Green Basket Market", 142_18], [10, "Corner Grocer", 88_40], [17, "Green Basket Market", 163_02], [24, "Corner Grocer", 97_75]]) {
      if (inPast(d)) transaction(visa, day(d), store, -vary(cents, m + d, 18_00), groceries, { typeRaw: "credit" });
    }
    for (const [d, place, cents] of [[8, "Taco Garden", 38_50], [15, "Noodle House", 54_20], [27, "Pizza Oven", 41_10]]) {
      if (inPast(d)) transaction(rewards, day(d), place, -vary(cents, m * d, 9_00), dining, { typeRaw: "credit" });
    }
    if (inPast(16) && m % 2 === 0) transaction(visa, day(16), "Office Supply Co", -vary(64_00, m, 20_00), businessExpense, { typeRaw: "credit" });
    if (inPast(28) && m % 3 === 0) transaction(checking, day(28), "Design Client", vary(950_00, m, 200_00), businessIncome);
    if (inPast(14)) transaction(visa, day(14), "QuickFuel", -vary(58_00, m, 12_00), gas, { typeRaw: "credit" });
    if (inPast(9)) transaction(rewards, day(9), "StreamBox", -15_99, streaming, { typeRaw: "credit" });
    if (inPast(22)) {
      const paid = transaction(checking, day(22), "Everyday Visa", -vary(440_00, m, 60_00), cardPayment, { typeRaw: "transfer" });
      add("LedgerTransaction", { account: visa, date: day(22), payee: "Joint Checking", amountCents: vary(440_00, m, 60_00), category: cardPayment, isCleared: day(22) <= today() ? 1 : 0, typeRaw: "transfer", transferPeer: paid, createdAt: new Date(createdAt += 60_000) });
    }
    if (inPast(25)) {
      const moved = transaction(checking, day(25), "Joint Savings", -300_00, cardPayment, { typeRaw: "transfer" });
      add("LedgerTransaction", { account: savings, date: day(25), payee: "Joint Checking", amountCents: 300_00, category: cardPayment, isCleared: day(25) <= today() ? 1 : 0, typeRaw: "transfer", transferPeer: moved, createdAt: new Date(createdAt += 60_000) });
    }
    add("BalanceSnapshot", { account: retirement, date: day(28), balanceCents: 164_000_00 + m * 1_450_00 + Math.round(Math.sin(m) * 900_00) });
    add("BalanceSnapshot", { account: mortgage, date: day(2), balanceCents: -(186_000_00 - m * 640_00) });
  }
  // Not cleared yet, one with an amount to check.
  transaction(visa, addDays(today(), -1), "Corner Grocer", -62_35, groceries, { isCleared: 0 });
  transaction(rewards, today(), "Taco Garden", -31_80, dining, { isCleared: 0, needsReview: 1 });
  transaction(checking, noon(2024, 11, 31), "Opening Balance", 4_500_00, null, { typeRaw: "deposit" });
  transaction(savings, noon(2024, 11, 31), "Opening Balance", 8_200_00, null, { typeRaw: "deposit" });

  // Recurring items, continuing after the transactions above.
  const nextMonth = (d) => {
    const date = noon(today().getFullYear(), today().getMonth(), d);
    return date > today() ? date : addMonths(date, 1);
  };
  const recurring = (payee, accountName, cents, d, categoryName, extra = {}) => add("RecurringItem", {
    ledger, id: crypto.randomUUID().toUpperCase(), payee, account: accountName, amountCents: cents, frequencyRaw: "monthly", isActive: 1,
    firstDate: nextMonth(d), nextDate: nextMonth(d), category: categoryName, typeRaw: "eft", amountModeRaw: "fixed", ...extra,
  });
  recurring("Lakeview Mortgage", checking, -1_850_00, 1, mortgagePayment, { remind: 1 });
  recurring("Acme Corp Payroll", checking, 3_200_00, 5, salary, { typeRaw: "deposit" });
  recurring("Acme Corp Payroll", checking, 3_200_00, 20, salary, { typeRaw: "deposit" });
  recurring("City Power & Water", checking, -210_00, 12, utilities, { amountModeRaw: "average" });
  recurring("StreamBox", rewards, -15_99, 9, streaming, { typeRaw: "credit" });
  recurring(null, checking, -300_00, 25, null, { transferAccount: savings, typeRaw: "transfer" });

  const goal = (name, target, saved, date, extra = {}) =>
    add("SavingsGoal", { ledger, name, targetCents: target, savedCents: saved, targetDate: date, createdAt: addMonths(today(), -6), ...extra });
  goal("Property Tax", 3_600_00, 2_100_00, noon(today().getFullYear() + 1, 0, 31), { repeatsYearly: 1, account: savings, symbolName: "house.fill" });
  goal("Summer Vacation", 4_000_00, 900_00, addMonths(today(), 6), { symbolName: "beach.umbrella.fill" });
  goal("New Laptop", 1_500_00, 1_500_00, addMonths(today(), 2));
  goal("Emergency Fund", 10_000_00, 6_250_00, null, { account: savings });
  goal("Old Couch", 800_00, 800_00, addMonths(today(), -3), { isArchived: 1 });

  const event = (name, month, day, kind, year = 2000, includesYear = 0) =>
    add("UpcomingEvent", { ledger, name, date: noon(year, month, day), kindRaw: kind, includesYear, remind: includesYear });
  const soon = addDays(today(), 6);
  event("Alex’s Birthday", soon.getMonth(), soon.getDate(), "birthday", 1988, 1);
  event("Anniversary", (today().getMonth() + 2) % 12, 14, "anniversary", 2012, 1);
  event("Sam’s Birthday", (today().getMonth() + 4) % 12, 3, "birthday");
  event("Family Reunion", (today().getMonth() + 7) % 12, 20, "specialDay");

  return [{ shared: false, records }];
}
