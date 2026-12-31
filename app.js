// Account Registry on the web: the household's iCloud data. Sign in with the Apple Account the app
// uses, and see everything worked out the app's way and change it. Nothing is saved in the browser
// but display choices.

import { config } from "./config.js";
import { CloudLoader, mergeSaved } from "./cloud.js";
import { commit, changedRecord, replacedRecord, plainReason } from "./write.js";
import { openEditor } from "./editor.js";
import { EditSession } from "./session.js";
import { setCleared, setVerified, undoing, isInUse, partNames, wentThrough, renamed, restoredNames } from "./edits.js";
import { AccountSession, CategorySession, UpdateSession, accountDraft, categoryDraft, fullNameOf } from "./items.js";
import { openAccountForm, openCategoryForm, openUpdateForm } from "./itemforms.js";
import { accountsPage, categoriesPage } from "./manage.js";
import { planningWith } from "./planning.js";
import { buildHousehold, groups, prettyName } from "./records.js";
import { analyze, isZeroBalanceCard } from "./calc.js";
import { el, amount, icon, kindIcons, exactMoney, shortDate } from "./ui.js";
import { dashboardPage } from "./dashboard.js";
import { registerPage } from "./register.js";
import { recurringPage } from "./recurring.js";
import { forecastPage } from "./forecast.js";
import { insightsPage } from "./insights.js";
import { trendsPage } from "./trends.js";
import { liabilitiesPage, liabilityDetailPage, payoffPage } from "./liabilities.js";
import { eventsPage } from "./events.js";
import { goalsPage } from "./goals.js";
import { businessPage } from "./business.js";
import { budgetPage } from "./budget.js";
import { categoryPage } from "./category.js";
import { settingsPage } from "./settings.js";
import { applyStyle, styleDefaults } from "./style.js";
import { SettingsSync } from "./settingsync.js";
import { sampleSources } from "./sample.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const isSample = params.has("sample");
// "?env=dev" opens the development data (builds run from Bitrig) for testing.
const environment = params.get("env") === "dev" ? "development" : config.environment;
const apiToken = config.apiTokens[environment];

const state = {
  model: null,
  isSignedIn: false,
  /// Search, cleared filter, and rows shown, per register; kept while the page is open.
  views: {},
};

// MARK: Display choices (the app's Settings and dashboard toggles), kept in this browser. The ones
// in Settings are shared with the app through iCloud.

const prefsKey = "accountRegistryPrefs";
const prefs = {
  balancesExpanded: false, hideZeroCards: true, showsClosedAccounts: false, startScreen: "dashboard", sidebarHidden: [], ...styleDefaults, ...JSON.parse(localStorage.getItem(prefsKey) ?? "{}"),
};
// Choices saved by older versions of this page.
if (prefs.startScreen === "all") prefs.startScreen = "allTransactions";
prefs.sidebarHidesZeroCards ??= prefs.hideZeroCards;

/// Shares the choices with the app while signed in.
let settingsSync = null;
/// Done once the first look at iCloud's choices is, or it has taken too long to wait for.
let settingsReady = null;

function setPref(key, value) {
  prefs[key] = value;
  localStorage.setItem(prefsKey, JSON.stringify(prefs));
  settingsSync?.changed(key);
  if (key === "hidesBalances") isRevealed = false;
  restyle();
}

/// Puts choices made in the app or on another computer to use.
function usePrefs(changes) {
  // A new start screen is for next time; stay on the page that's open.
  if (state.model && !location.hash) history.replaceState(null, "", startHash());
  Object.assign(prefs, changes);
  localStorage.setItem(prefsKey, JSON.stringify(prefs));
  restyle();
}

/// Amounts shown for now despite Hide Balances.
let isRevealed = false;

/// Draws everything again with the current choices, leaving the keyboard where it is.
function restyle() {
  applyStyle(prefs, isRevealed);
  $("reveal").hidden = !prefs.hidesBalances;
  $("reveal").textContent = isRevealed ? "Hide Amounts" : "Show Amounts";
  if (!state.model) return;
  const keepFocus = document.activeElement?.id;
  renderSidebar();
  renderPage({ keepScroll: true, keepFocus });
}

$("reveal").addEventListener("click", () => {
  isRevealed = !isRevealed;
  restyle();
});
// Leaving the page covers amounts again, like the app going to the background. Coming back looks
// for choices made in the app meanwhile.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && settingsSync && Date.now() - settingsSync.lastRead > 10_000) settingsSync.sync();
  if (!document.hidden || !isRevealed) return;
  isRevealed = false;
  restyle();
});

// MARK: iCloud

let container = null;
if (!isSample && apiToken && window.CloudKit) {
  CloudKit.configure({
    containers: [{
      containerIdentifier: config.containerIdentifier,
      apiTokenAuth: {
        apiToken,
        persist: true,
        signInButton: { id: "apple-sign-in-button", theme: "black" },
        signOutButton: { id: "apple-sign-out-button", theme: "white-with-outline" },
      },
      environment,
    }],
  });
  container = CloudKit.getDefaultContainer();
}

async function start() {
  if (isSample) return startSample();
  if (!container) {
    showSignInError(window.CloudKit
      ? "This website isn't connected to iCloud yet. Add the web key to config.js."
      : "Apple's sign-in didn't load. Check your connection and reload the page.");
    $("sign-in").disabled = true;
    return showSignedOut();
  }
  try {
    const user = await container.setUpAuth();
    if (user) signedIn(user); else signedOut();
  } catch (error) {
    showSignInError(signInErrorText(error));
    signedOut();
  }
}

function showSignedOut() {
  $("signed-in").hidden = true;
  $("signed-out").hidden = false;
}

function signedOut() {
  state.isSignedIn = false;
  showSignedOut();
  container.whenUserSignsIn().then(signedIn).catch((error) => {
    showSignInError(signInErrorText(error));
    signedOut();
  });
}

/// Presses CloudKit's own (hidden) sign-in or sign-out button, which opens Apple's window.
/// CloudKit draws its button with fixed sizes that don't fit this page, so the page shows its own.
function pressAppleButton(id) {
  const button = document.querySelector(`#${id} > .apple-auth-button`);
  if (button) button.click();
  else showSignInError("Apple's sign-in isn't ready yet. Reload the page and try again.");
}

$("sign-in").addEventListener("click", () => pressAppleButton("apple-sign-in-button"));
$("sign-out").addEventListener("click", signOut);

function signOut() {
  if (isSample) { location.href = location.pathname; return; }
  pressAppleButton("apple-sign-out-button");
}

// The sign-in window doesn't always report back, so check again when the person returns.
window.addEventListener("focus", async () => {
  if (state.isSignedIn || !container) return;
  try {
    const user = await container.setUpAuth();
    if (user) signedIn(user);
  } catch { /* still signed out */ }
});

async function signedIn(user) {
  if (state.isSignedIn) return;
  state.isSignedIn = true;
  $("sign-in-error").hidden = true;
  $("signed-out").hidden = true;
  $("signed-in").hidden = false;
  showAccount(user.lookupInfo?.emailAddress
    || [user.nameParts?.givenName, user.nameParts?.familyName].filter(Boolean).join(" "));
  if (!user.lookupInfo?.emailAddress) lookUpEmail();
  container.whenUserSignsOut().then(() => {
    // Nothing stays behind for the next person on this computer.
    state.model = null;
    state.views = {};
    loader = null;
    settingsSync?.stop();
    settingsSync = null;
    clearEdits();
    $("editor")?.close();
    $("page").replaceChildren();
    $("account-list").replaceChildren();
    showAccount("");
    signedOut();
  });
  startIdleTimer();
  settingsSync = new SettingsSync({
    database: container.privateCloudDatabase, prefs, use: usePrefs,
    onStatus: () => { if (state.model && currentRoute().key === "settings") redraw(); },
  });
  settingsReady = Promise.race([settingsSync.sync(), new Promise((resolve) => setTimeout(resolve, 3000))]);
  await load();
}

function showAccount(text) {
  const label = $("account-email");
  label.textContent = text ? `Signed in as ${text}` : "";
  label.title = text;
  label.hidden = !text;
}

async function lookUpEmail() {
  try {
    const identity = await container.fetchCurrentUserIdentity?.();
    const email = identity?.lookupInfo?.emailAddress;
    if (email) showAccount(email);
  } catch { /* the name stays */ }
}

function signInErrorText(error) {
  const detail = error?.reason || error?.ckErrorCode || error?.message || "";
  return `Sign in didn't finish${detail ? `: ${detail}` : ""}. Close the Apple window and try again.`;
}

function showSignInError(message) {
  $("sign-in-error").textContent = message;
  $("sign-in-error").hidden = false;
}

// MARK: Loading

/// Where loading from iCloud left off, in memory only; a refresh reads just the changes.
let loader = null;
/// How many items the last full load read: a single number, so the first load's progress bar
/// can show "of about 21,000". No financial details are saved.
const itemCountKey = "accountRegistryItemCount";

/// Reads what's new, or everything the first time. True when it worked.
async function load() {
  if (!loader) loader = new CloudLoader(container);
  const isFirstLoad = !state.model;
  hideError();
  $("refresh").disabled = true;
  if (isFirstLoad) showLoadingFrame();
  else setStatus("Updating…");
  const expected = Number(localStorage.getItem(itemCountKey)) || 0;
  try {
    const sources = await loader.load((count) => {
      if (isFirstLoad) updateLoadingFrame(count, expected);
      else setStatus(`Updating… ${count.toLocaleString()} changes`);
    });
    if (isFirstLoad) {
      // The start screen and look come first, so the page doesn't change right after opening.
      await settingsReady;
      localStorage.setItem(itemCountKey, String(sources.reduce((n, s) => n + s.records.length, 0)));
    }
    useSources(sources, { keepViews: !isFirstLoad });
    setStatus(`Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`);
    return true;
  } catch (error) {
    setStatus("");
    // A refresh that fails leaves what's already showing in place.
    if (isFirstLoad) $("page").replaceChildren();
    showError(isFirstLoad ? "Couldn't load your data from iCloud" : "Couldn't update from iCloud", error);
    return false;
  } finally {
    $("refresh").disabled = false;
  }
}

/// The page's outline while the first load runs: placeholder sidebar rows and cards, and a
/// progress bar, so there's something to look at during a long download.
function showLoadingFrame() {
  $("page-title").textContent = "Loading…";
  const list = $("account-list");
  list.replaceChildren(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    el("li", { className: "skeleton-row", style: `--w: ${[70, 85, 60, 75, 55, 80, 65, 72][i]}%` })));
  $("page").replaceChildren(el("div", { className: "loading-frame", "aria-busy": "true" },
    el("section", { className: "card loading-card" },
      el("div", { className: "loading-title" }, el("div", { className: "spinner" }), el("strong", {}, "Loading your accounts from iCloud")),
      el("div", { className: "progress-track" }, el("span", { id: "load-progress" })),
      el("p", { className: "caption", id: "load-count", role: "status" }, "Connecting…"),
      el("p", { className: "caption" }, "The first load reads every transaction. Refresh after that only reads what changed.")),
    el("div", { className: "skeleton-card hero-skeleton" }),
    el("div", { className: "skeleton-card" }),
    el("div", { className: "dashboard-columns" }, el("div", { className: "skeleton-card tall" }), el("div", { className: "skeleton-card tall" }))));
}

function updateLoadingFrame(count, expected) {
  const label = $("load-count");
  const bar = $("load-progress");
  if (!label || !bar) return;
  if (expected > 0) {
    bar.style.width = `${Math.min(count / expected, 0.98) * 100}%`;
    label.textContent = `${count.toLocaleString()} of about ${expected.toLocaleString()} items`;
  } else {
    // No estimate the very first time: a bar that keeps moving, and the count so far.
    bar.parentElement.classList.add("indeterminate");
    label.textContent = `${count.toLocaleString()} items so far`;
  }
}

function useSources(sources, { keepViews = false } = {}) {
  const household = buildHousehold(sources);
  state.model = household ? analyze(household) : null;
  if (!keepViews) state.views = {};
  // An update that arrives while someone types or tabs through the page leaves them where they were.
  const keepFocus = keepViews ? document.activeElement?.id : null;
  renderSidebar();
  renderPage({ keepScroll: keepViews, keepFocus });
}

$("refresh").addEventListener("click", () => {
  if (!isSample) {
    settingsSync?.sync();
    return inTurn(load);
  }
  clearEdits();
  useSources(sample = sampleSources());
});

// MARK: Saving changes

/// Sample data's records, changed on this page only.
let sample = null;
/// Changes saved since signing in, newest last, so Undo can put them back.
let undoStack = [];
let isUndoing = false;
/// What's being saved; its buttons wait.
const saving = new Set();
/// Saving and refreshing take turns, so each starts from the latest records.
let turn = Promise.resolve();
const inTurn = (work) => (turn = turn.then(work).catch((error) => showError("Something went wrong", error)));

function clearEdits() {
  undoStack = [];
  saving.clear();
  showUndo();
}

function showUndo() {
  const last = undoStack.at(-1);
  $("undo").hidden = !last;
  $("undo").title = last ? `Undo ${last.label}` : "";
  $("undo").setAttribute("aria-label", last ? `Undo ${last.label}` : "Undo");
}

const editing = {
  open: openTransaction,
  isSaving: (id) => saving.has(id),
  setCleared: (t, cleared) => edit(t, cleared ? "Mark Cleared" : "Mark Not Cleared", (now) => setCleared(now, cleared)),
  setVerified: (t, verified) => edit(t, verified ? "Mark Verified" : "Mark Needs Review", (now) => setVerified(now, verified)),
};

/// Saves a change to a transaction. `makeChanges` gets the transaction as it is when its turn comes.
function edit({ id, payee }, label, makeChanges) {
  const button = document.activeElement?.id;
  saving.add(id);
  redraw();
  inTurn(async () => {
    try {
      const transaction = state.model?.transactions.find((t) => t.id === id);
      const changes = transaction ? makeChanges(transaction) : [];
      if (changes.length && await save({ update: changes }, `“${payee || "Transfer"}”`)) {
        undoStack.push({ label, payee, step: { update: changes }, time: new Date() });
        setStatus(`${label}: saved`);
      }
    } finally {
      saving.delete(id);
      showUndo();
      redraw(button);
    }
  });
}

$("undo").addEventListener("click", () => undo(undoStack.at(-1)));

/// Puts back a change: the newest one from the Undo button, or any from Settings.
function undo(last) {
  const button = document.activeElement?.id;
  isUndoing = $("undo").disabled = true;
  redraw();
  inTurn(async () => {
    const remove = () => { undoStack = undoStack.filter((entry) => entry !== last); };
    try {
      if (!undoStack.includes(last) || !state.model) return;
      // Start from the latest version, which also shows whether an earlier try did go through.
      hideError();
      if (!await readLatest() || !state.model) return;
      const records = new Map(state.model.source.records.map((r) => [r.recordName, r]));
      const recordNamed = (name) => records.get(name);
      const isDone = last.tried && wentThrough(last.tried, recordNamed);
      // Split parts added or replaced since, such as in the app, count as a change too.
      const { parts } = last;
      const hasSameParts = !parts || String(partNames(state.model.source.records, parts.of)) === String([...parts.names].sort());
      const inUse = !isDone && isInUse(last.step, state.model.source.records);
      const step = isDone ? last.tried : hasSameParts && !inUse ? undoing(last.step, recordNamed) : null;
      if (inUse) {
        showError(`“${last.payee}” is in use now, so adding it wasn't undone. Undo or change what uses it first, or ${{ "Add Account": "close", "Add Recurring Item": "pause" }[last.label] ?? "hide"} it instead`);
      } else if (!step && last !== undoStack.at(-1)) {
        showError(`“${last.payee || "Transfer"}” was changed again since, so it wasn't undone. If you changed it again here, undo the later change first`);
      } else if (!step) {
        remove();
        showError(`“${last.payee || "Transfer"}” was changed again since, so it wasn't undone`);
      } else if (isDone || await save(last.tried = step, `“${last.payee || "Transfer"}”`)) {
        remove();
        // A transaction that was added back has a new record name; earlier changes to it follow.
        const names = restoredNames(last.step);
        const name = (old) => names.get(old) ?? old;
        if (names.size) for (const entry of undoStack) {
          entry.step = renamed(entry.step, names);
          if (entry.parts) entry.parts = { of: name(entry.parts.of), names: entry.parts.names.map(name) };
        }
        setStatus(`Undid ${last.label}`);
      }
    } finally {
      isUndoing = $("undo").disabled = false;
      showUndo();
      redraw(button);
    }
  });
}

/// Reads what's new in iCloud before a save. True when it worked; sample data is always current.
const readLatest = async () => isSample || load();

/// Waits its turn, then does the work of a form or button. Returns the message to show, if any.
const whenReady = (label, payee, work) => new Promise((resolve) => inTurn(async () => {
  if (!state.model) return resolve(null); // Signed out meanwhile.
  hideError();
  setStatus("Saving…");
  let result;
  try {
    result = await work();
  } catch (error) {
    console.error(`${label} didn't finish`, error);
    result = { problem: "Something went wrong on this page. Close this, then Refresh to see whether it was saved." };
  }
  const { problem, step, parts } = result;
  if (step && state.model) undoStack.push({ label, payee, step, parts, time: new Date() });
  setStatus(problem ? "" : step ? `${label}: saved` : "No changes");
  showUndo();
  resolve(problem ?? null);
}));

/// Opens the form for a new transaction, or to edit or delete one. session.js does the saving.
function openTransaction(transaction = null) {
  const session = new EditSession({ transaction, getModel: () => state.model, apply, load: readLatest });
  openEditor({
    model: state.model,
    account: currentRoute().account,
    transaction,
    onSave: (draft) => whenReady(transaction ? "Edit Transaction" : "Add Transaction",
      draft.type === "transfer" ? "" : draft.payee.trim(), () => session.save(draft)),
    onDelete: (choice) => whenReady("Delete Transaction", prettyName(transaction.payee), () => session.remove(choice)),
    onClose: () => ((transaction && document.getElementById(`open-${transaction.id}`)) ?? $("new-transaction")).focus({ preventScroll: true }),
  });
}
$("new-transaction").addEventListener("click", () => openTransaction());

/// What a form for an account, category, or balance update needs to save.
const saver = { getModel: () => state.model, apply, load: readLatest };
/// Puts the keyboard back on the button that opened a form, or the page's button for new ones.
const focusOn = (...ids) => () => ids.map((id) => document.getElementById(id)).find(Boolean)?.focus({ preventScroll: true });

/// Changing accounts, categories, budgets, and balance updates (items.js has the rules).
const managing = {
  isSaving: (id) => saving.has(id),
  openAccount(account = null) {
    const session = new AccountSession({ account, ...saver });
    openAccountForm({
      account,
      onSave: (draft) => whenReady(account ? "Edit Account" : "Add Account", prettyName(draft.name.trim()), () => session.save(draft)),
      onClose: focusOn(`item-open-${account?.id}`, "new-item"),
    });
  },
  openCategory(category = null) {
    const session = new CategorySession({ category, ...saver });
    openCategoryForm({
      model: state.model, category,
      onSave: (draft) => whenReady(category ? "Edit Category" : "Add Category", fullNameOf(draft), () => session.save(draft)),
      onDelete: () => whenReady("Delete Category", category.fullName, () => session.remove()),
      onClose: focusOn(`item-open-${category?.id}`, "edit-category", "new-item"),
    });
  },
  updateBalance(account) {
    const session = new UpdateSession({ account, ...saver });
    openUpdateForm({
      model: state.model, account,
      onSave: (draft) => whenReady("Update Balance", account.title, () => session.save(draft)),
      onClose: focusOn("update-balance"),
    });
  },
  setClosed: (account, isClosed) => quickly(account.id, isClosed ? "Close Account" : "Reopen Account", account.title,
    () => new AccountSession({ account, isForm: false, ...saver }).save({ ...accountDraft(account), isClosed })),
  setHidden: (category, isHidden) => quickly(category.id, isHidden ? "Hide Category" : "Show Category", category.fullName,
    () => new CategorySession({ category, isForm: false, ...saver }).save({ ...categoryDraft(category), isHidden })),
  deleteUpdate(account, snapshot) {
    if (!confirm(`Delete the ${shortDate(snapshot.date)} update?\n\n${account.title}, ${exactMoney(snapshot.cents)}. It will be deleted from the app on all your devices too. Undo can bring it back until you close this page.`)) return;
    quickly(snapshot.id, "Delete Update", account.title, () => new UpdateSession({ account, snapshot, isForm: false, ...saver }).remove());
  },
};

/// Changing recurring items, goals, events, and the Business Expense settings.
const planning = planningWith({
  saver, whenReady, quickly, isSaving: (id) => saving.has(id), focusBack: (id) => focusOn(id, "new-item"),
});

/// Saves a change made with a button on the page, which waits until it's done.
async function quickly(id, label, name, work) {
  const button = document.activeElement?.id;
  saving.add(id);
  redraw();
  const problem = await whenReady(label, name, work);
  saving.delete(id);
  redraw(button);
  if (problem) showError(problem);
}

/// Saves a step together to the household's place in iCloud and shows the result.
async function apply({ update = [], create = [], remove = [] }) {
  const { source } = state.model;
  const empties = ({ fields }) => Object.values(fields).includes(null);
  const step = {
    update: update.filter((c) => !empties(c)).map((c) => changedRecord(c.record, c.fields)),
    replace: update.filter(empties).map((c) => replacedRecord(c.record, c.fields)),
    create, remove,
  };
  if (isSample) {
    const changed = new Map([...step.update, ...step.replace.map((r) => ({ ...r, isWhole: true }))].map((r) => [r.recordName, r]));
    const removed = new Set(remove.map((r) => r.recordName));
    source.records = [...source.records.filter((r) => !removed.has(r.recordName))
      .map((r) => (changed.has(r.recordName) ? mergeSaved(r, changed.get(r.recordName)) : r)), ...create.map((r) => ({ ...r }))];
    return useSources(sample, { keepViews: true });
  }
  const current = loader;
  const saved = await commit(source.database, source.zoneID, step);
  if (loader !== current) return; // Signed out meanwhile.
  loader.applySaved(source.key, saved);
  useSources(loader.sources(), { keepViews: true });
}

/// Saves a step, with a message on the page when it couldn't be. True when it was saved.
async function save(step, name) {
  hideError();
  setStatus("Saving…");
  const current = loader;
  try {
    await apply(step);
    return loader === current;
  } catch (error) {
    if (loader !== current) return false;
    setStatus("");
    if (error.isConflict) {
      await load();
      showError(`${name} was just changed in the app or on another device, so your change wasn't saved. The latest version is showing now; try again if it still needs the change`);
    } else {
      showError(`Couldn't save the change to ${name}`, error);
    }
    return false;
  }
}

/// Draws the page again in place. The keyboard stays where it is, or goes back to `button`, which
/// loses it while its change saves.
function redraw(button) {
  if (state.model) renderPage({ keepScroll: true, keepFocus: document.activeElement?.id || button });
}

function startSample() {
  state.isSignedIn = true;
  $("signed-out").hidden = true;
  $("signed-in").hidden = false;
  $("sample-banner").hidden = false;
  showAccount("Sample Data");
  useSources(sample = sampleSources());
  setStatus("Sample data");
}

// MARK: Pages

/// The page to open to, from Settings: a screen, or an account's register while it's open.
function startHash() {
  const [screen, id] = prefs.startScreen.split(":");
  if (screen !== "account") return routes[screen === "allTransactions" ? "all" : screen] ?? routes.dashboard;
  // Older versions of this page saved iCloud's name for the account.
  const account = state.model?.registerAccounts.find((a) => a.startID === id || a.id === id);
  return account ? `#/account/${encodeURIComponent(account.id)}` : routes.dashboard;
}

/// The page from the address: #/dashboard, #/transactions, or #/account/<id>.
function currentRoute() {
  const [, page = "dashboard", id, from] = (location.hash || startHash()).split("/");
  if (page === "account" && id) {
    const account = state.model?.accounts.find((a) => a.id === decodeURIComponent(id));
    if (account) return { key: `account:${account.id}`, title: account.title, account };
  }
  if (page === "liability" && id) {
    const account = state.model?.accounts.find((a) => a.id === decodeURIComponent(id));
    if (account) return { key: `liability:${account.id}`, nav: "liabilities", title: account.title, account };
  }
  if (page === "category" && id) {
    const category = state.model?.categories.find((c) => c.id === decodeURIComponent(id));
    if (category) return { key: `category:${category.id}`, nav: from === "budget" ? "budget" : "categories", title: category.fullName, category };
    if (from === "budget") return { key: "budget", title: "Budget" };
    return { key: "categories", title: "Categories & Budgets" };
  }
  if (page === "liabilities") return { key: "liabilities", title: "Liabilities" };
  if (page === "payoff") return { key: "payoff", nav: "liabilities", title: "Payoff Plan" };
  if (page === "transactions") return { key: "all", title: "All Transactions" };
  if (page === "accounts") return { key: "accounts", title: "Accounts" };
  if (page === "categories") return { key: "categories", title: "Categories & Budgets" };
  if (page === "settings") return { key: "settings", title: "Settings" };
  if (page === "recurring") return { key: "recurring", title: "Recurring" };
  if (page === "forecast") return { key: "forecast", title: "Balance Forecast" };
  if (page === "events") return { key: "events", title: "Upcoming Events" };
  if (page === "goals") return { key: "goals", title: "Savings Goals" };
  if (page === "business") return { key: "business", title: "Business Expense" };
  if (page === "budget") return { key: "budget", title: "Budget" };
  if (page === "insights") return { key: "insights", title: "Insights" };
  if (page === "trends") return { key: "trends", title: "Trends" };
  return { key: "dashboard", title: "Dashboard" };
}

function go(hash) {
  setMenuOpen(false);
  if (location.hash === hash) return;
  location.hash = hash;
}

/// The addresses of the sidebar's pages.
const routes = { dashboard: "#/dashboard", all: "#/transactions", recurring: "#/recurring", forecast: "#/forecast", insights: "#/insights", trends: "#/trends", liabilities: "#/liabilities", events: "#/events", goals: "#/goals", business: "#/business", budget: "#/budget", accounts: "#/accounts", categories: "#/categories", settings: "#/settings" };

const openAccount = (account) => go(`#/account/${encodeURIComponent(account.id)}`);

/// Shows a category's last 12 months, from the Budget or Categories & Budgets page.
const openCategory = (from) => (category) => go(`#/category/${encodeURIComponent(category.id)}${from ? `/${from}` : ""}`);

window.addEventListener("hashchange", () => {
  window.scrollTo(0, 0);
  render();
});

function render() {
  renderSidebar();
  renderPage();
}

function renderPage(options = {}) {
  const page = $("page");
  if (!state.model) {
    $("new-transaction").hidden = true;
    $("page-title").textContent = "Account Registry";
    page.replaceChildren(el("section", { className: "card empty" },
      el("h3", {}, "No household found"),
      el("p", { className: "muted" }, "This Apple Account has no Account Registry data in iCloud yet. Turn on iCloud Sync in the app’s Settings, using the same Apple Account, then choose Refresh.")));
    return;
  }
  const route = currentRoute();
  // Only where the new transaction would show: All Transactions, or an open account's register.
  $("new-transaction").hidden = !(route.key === "all" ? state.model.registerAccounts.length
    : route.key.startsWith("account:") && state.model.registerAccounts.includes(route.account));
  $("page-title").textContent = route.title;
  document.title = `${route.title} · Account Registry`;
  for (const button of $("signed-in").querySelectorAll("[data-route]")) {
    button.setAttribute("aria-current", button.dataset.route === (route.nav ?? route.key) ? "page" : "false");
  }
  const scroll = window.scrollY;
  const view = state.views[route.key] ??= {};
  const setView = (changes, how = {}) => {
    Object.assign(view, changes);
    renderPage(how);
  };
  const model = state.model;
  const pages = {
    settings: () => settingsPage({ model, prefs, setPref, sections: sidebarSections, changes: undoStack, undo, isUndoing,
      syncStatus: settingsSync?.isWaiting ? "Your latest choices haven’t reached iCloud yet. They’re kept here and sent again when you choose Refresh or come back to this page." : null }),
    accounts: () => accountsPage({ model, managing }),
    categories: () => categoriesPage({ model, view, setView, managing, openCategory: openCategory() }),
    dashboard: () => dashboardPage({ model, openAccount, openPage: (key) => go(routes[key]), prefs, setPref }),
    recurring: () => recurringPage({ model, view, setView, prefs, setPref, planning }),
    forecast: () => forecastPage({ model, prefs, setPref }),
    events: () => eventsPage({ model, view, setView, planning }),
    goals: () => goalsPage({ model, view, setView, planning }),
    business: () => businessPage({ model, view, setView, planning }),
    budget: () => budgetPage({ model, prefs, setPref, openCategory: openCategory("budget") }),
    insights: () => insightsPage({ model, view, setView, prefs, setPref }),
    trends: () => trendsPage({ model, view, setView, prefs, setPref }),
    liabilities: () => liabilitiesPage({ model, prefs, setPref, go }),
    payoff: () => payoffPage({ model, prefs, setPref, go }),
  };
  if (route.key.startsWith("liability:")) pages[route.key] = () => liabilityDetailPage({ model, account: route.account, prefs, go });
  if (route.category) pages[route.key] = () => categoryPage({ model, category: route.category, managing,
    back: { title: route.nav === "budget" ? "Budget" : "Categories & Budgets", onClick: () => go(routes[route.nav]) } });
  try {
    page.replaceChildren((pages[route.key] ?? (() => registerPage({ model, account: route.account ?? null, view, setView, editing, managing })))());
  } catch (error) {
    // A page that can't be drawn says so, instead of leaving the last page on screen.
    console.error(`Couldn't show ${route.title}`, error);
    page.replaceChildren(el("section", { className: "card empty" },
      el("h3", {}, `${route.title} couldn’t be shown`),
      el("p", { className: "muted" }, "Something in the data or the website tripped it up. Try Refresh, or choose another page."),
      el("p", { className: "caption" }, String(error?.message ?? error))));
    // Start this page fresh next time, in case a remembered choice caused it.
    delete state.views[route.key];
  }
  if (options.keepScroll) window.scrollTo(0, scroll);
  if (options.keepFocus) {
    const field = document.getElementById(options.keepFocus);
    if (field && field !== document.activeElement) {
      field.focus({ preventScroll: true });
      if (["text", "search"].includes(field.type)) field.setSelectionRange(field.value.length, field.value.length);
    }
  }
}

/// The sidebar's Plan and Reports sections, in the app's order (SidebarEntry.plan, .reports).
const sidebarSections = [
  { title: "Plan", entries: [
    ["recurring", "Recurring", "repeat"],
    ["forecast", "Balance Forecast", "trend"],
    ["goals", "Savings Goals", "target"],
    ["events", "Upcoming Events", "gift"],
  ] },
  { title: "Reports", entries: [
    ["budget", "Budget", "pie"],
    ["insights", "Insights", "chart"],
    ["trends", "Trends", "barAxis"],
    ["liabilities", "Liabilities", "credit"],
    ["business", "Business Expense", "briefcase"],
  ] },
];

function renderSidebar() {
  const model = state.model;
  $("household-name").textContent = model ? model.name : "";
  $("household-name").hidden = !model;
  const list = $("account-list");
  list.replaceChildren();
  if (!model) return;
  const navButton = (route, label, iconName, trailing) => el("li", {}, el("button", {
    type: "button", "data-route": route, onClick: () => go(routes[route] ?? `#/account/${encodeURIComponent(route.slice(8))}`),
  }, el("span", { className: "nav-icon" }, icon(iconName)), el("span", { className: "nav-label" }, label), trailing));
  // Sections start open; closing one is remembered, like the app.
  const collapsed = new Set(prefs.sidebarCollapsed ?? []);
  const section = (title, trailing) => {
    const open = !collapsed.has(title);
    list.append(el("li", { className: "section" }, el("button", {
      type: "button", className: "section-toggle", "aria-expanded": String(open),
      onClick: () => {
        const next = new Set(collapsed);
        if (open) next.add(title); else next.delete(title);
        prefs.sidebarCollapsed = [...next];
        localStorage.setItem(prefsKey, JSON.stringify(prefs));
        renderSidebar();
        renderPage({ keepScroll: true });
      },
    }, el("span", { className: "toggle-title" }, title), trailing, icon("chevron", `icon chevron ${open ? "" : "closed"}`))));
    return open;
  };

  list.append(navButton("dashboard", "Dashboard", "dashboard"));
  list.append(navButton("all", "All Transactions", "list"));
  for (const { title, entries } of sidebarSections) {
    const available = entries.filter(([key]) => routes[key] && !prefs.sidebarHidden.includes(key));
    if (!available.length) continue;
    if (!section(title)) continue;
    for (const [key, label, iconName] of available) list.append(navButton(key, label, iconName));
  }
  const route = currentRoute();
  for (const group of groups) {
    // $0 cards follow Hide $0 Credit Cards, unless one is open.
    const accounts = (prefs.showsClosedAccounts ? model.accounts : model.openAccounts).filter((a) => groupKey(a) === group.key
      && !(prefs.sidebarHidesZeroCards && isZeroBalanceCard(model, a) && route.account !== a));
    if (!accounts.length) continue;
    const total = accounts.filter((a) => !a.isClosed).reduce((sum, a) => sum + model.balance(a).cleared, 0);
    if (!section(group.title, amount(total, "nav-amount section-total"))) continue;
    for (const account of accounts) {
      list.append(navButton(`account:${account.id}`, account.isClosed ? `${account.title} · Closed` : account.title, kindIcons[account.kind],
        amount(model.balance(account).cleared, "nav-amount")));
    }
  }
  if (section("Manage")) {
    list.append(navButton("accounts", "Accounts", "cash"), navButton("categories", "Categories & Budgets", "tag"), navButton("settings", "Settings", "gear"));
  }
  for (const button of list.querySelectorAll("[data-route]")) {
    button.setAttribute("aria-current", button.dataset.route === (route.nav ?? route.key) ? "page" : "false");
  }
}

const groupKey = (account) => ({ checking: "cash", savings: "cash", credit: "credit", investment: "investments" }[account.kind] ?? "loans");

// MARK: Phone layout: the sidebar is a drawer

function setMenuOpen(open) {
  $("signed-in").classList.toggle("menu-open", open);
  $("menu-button").setAttribute("aria-expanded", String(open));
}
$("menu-button").addEventListener("click", () => setMenuOpen(true));
$("sidebar-close").addEventListener("click", () => setMenuOpen(false));
$("sidebar-backdrop").addEventListener("click", () => setMenuOpen(false));
document.addEventListener("keydown", (event) => { if (event.key === "Escape") setMenuOpen(false); });

// MARK: Signing out after a while with no activity, since the page shows finances

let idleTimer = null;
function startIdleTimer() {
  const reset = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (state.isSignedIn) signOut(); }, config.idleSignOutMinutes * 60_000);
  };
  for (const name of ["pointerdown", "keydown", "scroll", "visibilitychange"]) {
    window.addEventListener(name, reset, { passive: true });
  }
  reset();
}

// MARK: Status and errors

function setStatus(text) { $("sync-status").textContent = text; }

function showError(message, error) {
  console.error(message, error);
  $("error").textContent = error ? `${message}. ${plainReason(error)}` : message;
  $("error").hidden = false;
}

function hideError() { $("error").hidden = true; }

// With Appearance on Automatic, the page follows the computer's light and dark mode.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", restyle);

restyle();

start();
