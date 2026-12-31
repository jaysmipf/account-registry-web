// Turning the app's iCloud records back into accounts, categories, and transactions.
//
// Core Data's iCloud sync names each field "CD_" plus the attribute's name. Links between items
// (a transaction's account, a split's transaction) hold the linked record's name. True and false
// are stored as 1 and 0, dates as milliseconds, and money as whole cents.

const value = (record, key) => record.fields?.[`CD_${key}`]?.value ?? null;
const text = (record, key) => value(record, key) ?? "";
const number = (record, key) => Number(value(record, key) ?? 0);
const bool = (record, key) => Boolean(value(record, key));
const date = (record, key) => {
  const raw = value(record, key);
  return raw == null ? null : new Date(raw);
};

/// "Joint::Checking" shows as "Joint Checking" (the app's AccountName.pretty).
export function prettyName(name) {
  if (!name.includes("::")) return name;
  return name.split("::").map((part) => part.trim()).filter(Boolean).join(" ");
}

export const compareNames = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/// The household to show, from the records of each source: a household shared with this
/// person comes first, like the app; otherwise the one that holds the most accounts.
export function buildHousehold(sources) {
  const candidates = [];
  for (const source of sources) {
    const byType = groupByType(source.records);
    for (const ledger of byType.CD_Ledger ?? []) {
      const accounts = (byType.CD_Account ?? []).filter((a) => value(a, "ledger") === ledger.recordName).length;
      candidates.push({ source, byType, ledger, accounts });
    }
  }
  if (candidates.length === 0) return null;
  const pool = candidates.some((c) => c.source.shared) ? candidates.filter((c) => c.source.shared) : candidates;
  pool.sort((a, b) => b.accounts - a.accounts
    || (date(a.ledger, "createdAt") ?? 0) - (date(b.ledger, "createdAt") ?? 0));
  const { byType, ledger, source } = pool[0];
  return { ...household(byType, ledger, source.shared), source };
}

function groupByType(records) {
  const result = {};
  for (const record of records) (result[record.recordType] ??= []).push(record);
  return result;
}

function household(byType, ledgerRecord, isShared) {
  const ledgerID = ledgerRecord.recordName;
  const inLedger = (type) => (byType[type] ?? []).filter((r) => value(r, "ledger") === ledgerID);

  // Accounts
  const accounts = new Map();
  for (const record of inLedger("CD_Account")) {
    const kind = text(record, "kindRaw") || "checking";
    const name = text(record, "name") || "Untitled Account";
    accounts.set(record.recordName, {
      id: record.recordName,
      record,
      name,
      title: prettyName(name),
      institution: text(record, "institution"),
      number: text(record, "number"),
      /// How Start Screen names it, the same as in the app.
      startID: text(record, "id").toUpperCase() || record.recordName,
      kind: kinds[kind] ? kind : "checking",
      accountClass: text(record, "classRaw") || kinds[kind]?.accountClass || "asset",
      ownership: text(record, "ownershipRaw") || null,
      isManual: bool(record, "isManual"),
      isClosed: bool(record, "isClosed"),
      isHiddenFromDashboard: bool(record, "isHiddenFromDashboard"),
      creditLimitCents: number(record, "creditLimitCents"),
      apr: number(record, "apr"),
      paymentMethod: paymentMethods[text(record, "paymentMethodRaw")] ? text(record, "paymentMethodRaw") : "payInFull",
      fixedPaymentCents: number(record, "fixedPaymentCents"),
      monthlyEscrowCents: number(record, "monthlyEscrowCents"),
      snapshots: [],
    });
  }
  for (const record of byType.CD_BalanceSnapshot ?? []) {
    const account = accounts.get(value(record, "account"));
    const day = date(record, "date");
    if (account && day) account.snapshots.push({ id: record.recordName, record, account, date: day, cents: number(record, "balanceCents") });
  }

  // Categories, with budgets for specific months
  const categories = new Map();
  for (const record of inLedger("CD_BudgetCategory")) {
    const group = text(record, "group");
    const name = text(record, "name");
    categories.set(record.recordName, {
      id: record.recordName,
      record,
      group,
      name,
      fullName: !name || name === group ? group : `${group}::${name}`,
      kind: text(record, "kindRaw") || "expense",
      monthlyBudgetCents: number(record, "monthlyBudgetCents"),
      excludeFromBudget: bool(record, "excludeFromBudget"),
      isHidden: bool(record, "isHidden"),
      budgetAmounts: new Map(),
      budgetRecords: [],
    });
  }
  // Two devices can each add an amount for the same month before they sync. The lowest ID counts,
  // like in the app (BudgetCategory.amountsByMonth), and comes first in `budgetRecords`.
  const idOf = (record) => text(record, "id").toUpperCase() || "~";
  const budgetRecords = [...(byType.CD_BudgetAmount ?? [])].sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
  for (const record of budgetRecords) {
    const category = categories.get(value(record, "category"));
    const month = number(record, "month");
    if (category && !category.budgetAmounts.has(month)) category.budgetAmounts.set(month, number(record, "amountCents"));
    category?.budgetRecords.push(record);
  }

  // Recurring items
  const recurring = new Map();
  for (const record of inLedger("CD_RecurringItem")) {
    recurring.set(record.recordName, {
      id: record.recordName,
      record,
      /// The app's own ID for it, part of the key that marks the payments it adds.
      itemID: text(record, "id").toUpperCase(),
      who: text(record, "whoRaw") || null,
      checkNumber: text(record, "checkNumber"),
      payee: text(record, "payee"),
      type: text(record, "typeRaw") || "debit",
      amountCents: number(record, "amountCents"),
      amountMode: text(record, "amountModeRaw") || "fixed",
      frequency: text(record, "frequencyRaw") || "monthly",
      firstDate: date(record, "firstDate"),
      nextDate: date(record, "nextDate"),
      endDate: date(record, "endDate"),
      isActive: bool(record, "isActive"),
      remind: bool(record, "remind"),
      notes: text(record, "notes"),
      importKey: text(record, "importKey"),
      account: accounts.get(value(record, "account")) ?? null,
      transferAccount: accounts.get(value(record, "transferAccount")) ?? null,
      category: categories.get(value(record, "category")) ?? null,
      scheduledAmounts: parseScheduledAmounts(text(record, "scheduledAmountsRaw")),
    });
  }

  for (const item of recurring.values()) {
    // Imported from the sheet's Subscriptions tab, or in a subscription or streaming category.
    const name = (item.category?.fullName ?? "").toLowerCase();
    item.isSubscription = item.importKey.startsWith("subscription|") || name.includes("subscription") || name.includes("streaming");
  }

  // Transactions, with their splits and transfer sides
  const transactions = new Map();
  for (const record of byType.CD_LedgerTransaction ?? []) {
    const account = accounts.get(value(record, "account"));
    if (!account) continue;
    transactions.set(record.recordName, {
      id: record.recordName,
      record,
      date: date(record, "date") ?? new Date(0),
      createdAt: date(record, "createdAt") ?? new Date(0),
      type: text(record, "typeRaw") || "debit",
      checkNumber: text(record, "checkNumber"),
      payee: text(record, "payee"),
      notes: text(record, "notes"),
      amountCents: number(record, "amountCents"),
      isCleared: bool(record, "isCleared"),
      needsReview: bool(record, "needsReview"),
      who: text(record, "whoRaw") || null,
      account,
      category: categories.get(value(record, "category")) ?? null,
      peerID: value(record, "transferPeer"),
      recurringItem: recurring.get(value(record, "recurringItem")) ?? null,
      splits: [],
    });
  }
  // Each side of a transfer points at the other; fill in whichever side is missing.
  for (const transaction of transactions.values()) {
    const peer = transaction.peerID ? transactions.get(transaction.peerID) : null;
    transaction.peer = peer ?? null;
    if (peer && !peer.peerID) { peer.peerID = transaction.id; peer.peer = transaction; }
  }
  for (const record of byType.CD_TransactionSplit ?? []) {
    transactions.get(value(record, "transaction"))?.splits.push({
      id: record.recordName,
      record,
      notes: text(record, "notes"),
      order: number(record, "order"),
      amountCents: number(record, "amountCents"),
      category: categories.get(value(record, "category")) ?? null,
    });
  }
  for (const transaction of transactions.values()) {
    transaction.splits.sort((a, b) => a.order - b.order);
    transaction.categoryLabel = categoryLabel(transaction);
  }

  // Savings goals, by date (open-ended last), then name
  const goals = inLedger("CD_SavingsGoal").map((record) => ({
    id: record.recordName,
    record,
    symbolName: text(record, "symbolName") || "target",
    name: text(record, "name").trim() || "Goal",
    notes: text(record, "notes"),
    targetCents: number(record, "targetCents"),
    savedCents: number(record, "savedCents"),
    targetDate: date(record, "targetDate"),
    repeatsYearly: bool(record, "repeatsYearly"),
    isArchived: bool(record, "isArchived"),
    createdAt: date(record, "createdAt"),
    account: accounts.get(value(record, "account")) ?? null,
  })).sort((a, b) => ((a.targetDate ?? Infinity) - (b.targetDate ?? Infinity)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // Business expense settings, one per tax year
  const businessSettings = inLedger("CD_BusinessSetting").map((record) => ({
    id: record.recordName,
    record,
    year: number(record, "year"),
    homeOfficePercent: number(record, "homeOfficePercent"),
    payees: text(record, "payees").split("\n").map((p) => p.trim()).filter(Boolean),
  }));

  // Yearly events
  const events = inLedger("CD_UpcomingEvent").map((record) => ({
    id: record.recordName,
    record,
    name: text(record, "name") || "Event",
    date: date(record, "date"),
    kind: text(record, "kindRaw") || "specialDay",
    includesYear: bool(record, "includesYear"),
    remind: bool(record, "remind"),
  }));

  const sortedAccounts = [...accounts.values()].sort((a, b) => compareNames(a.name, b.name));
  return {
    id: ledgerID,
    name: text(ledgerRecord, "name") || "Household",
    isShared,
    accounts: sortedAccounts,
    categories: [...categories.values()],
    recurring: [...recurring.values()],
    transactions: [...transactions.values()],
    events,
    goals,
    businessSettings,
  };
}

/// "2027-01-15=-41280,2027-02-15=-41280" as a map of day keys to cents.
function parseScheduledAmounts(raw) {
  const result = new Map();
  for (const entry of raw.split(",")) {
    const [day, cents] = entry.split("=");
    if (!day || cents == null || !/^-?\d+$/.test(cents.trim())) continue;
    const [y, m, d] = day.split("-").map(Number);
    if (!y || !m || !d) continue;
    const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    result.set(key, Number(cents));
  }
  return result;
}

/// The category, or "Split: Groceries, Household" for a split transaction.
function categoryLabel(transaction) {
  if (transaction.splits.length === 0) return transaction.category?.fullName ?? "";
  const names = transaction.splits.map((s) => s.category ? (s.category.name || s.category.group) : "Uncategorized");
  return `Split: ${names.join(", ")}`;
}

/// Account types: their sidebar group, asset or liability, and title (the app's AccountKind).
export const kinds = {
  checking: { title: "Checking", group: "cash", accountClass: "asset" },
  savings: { title: "Savings", group: "cash", accountClass: "asset" },
  credit: { title: "Credit Card", group: "credit", accountClass: "liability" },
  investment: { title: "Investment", group: "investments", accountClass: "asset" },
  mortgage: { title: "Mortgage", group: "loans", accountClass: "liability" },
  autoLoan: { title: "Auto Loan", group: "loans", accountClass: "liability" },
  loan: { title: "Loan", group: "loans", accountClass: "liability" },
};

export const groups = [
  { key: "cash", title: "Cash" },
  { key: "credit", title: "Credit Cards" },
  { key: "investments", title: "Investments" },
  { key: "loans", title: "Loans" },
];

export const frequencies = {
  weekly: "Weekly", biweekly: "Every 2 Weeks", monthly: "Monthly", quarterly: "Quarterly", annual: "Annually",
};

/// The payoff methods the sheet compares for each debt (the app's PaymentMethod), in its order.
export const paymentMethods = {
  payInFull: "Pay in Full", fixedPayment: "Fixed Payment", percent3: "3% Payment", sixEqual: "6 Equal Payments", twelveEqual: "12 Equal Payments",
};

/// How a recurring item's amount is worked out (the app's AmountMode).
export const amountModes = { fixed: "Fixed Amount", average: "Average of Last 3", mostRecent: "Most Recent" };

export const eventKinds = {
  birthday: { title: "Birthday", icon: "gift" },
  anniversary: { title: "Anniversary", icon: "heart" },
  specialDay: { title: "Special Day", icon: "star" },
};

export const perYear = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, annual: 1 };

export const transactionTypes = {
  atm: "ATM", check: "Check", debit: "Debit", credit: "Credit", deposit: "Deposit", eft: "EFT", transfer: "Transfer", withdrawal: "Withdrawal",
};
