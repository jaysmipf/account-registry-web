// Account Registry on the web: the household's iCloud data. Sign in with the Apple Account the app
// uses, and see the Dashboard and registers worked out the app's way. Transactions can be added,
// edited, deleted, and marked cleared and verified; nothing is saved in the browser but display
// choices.

import { config } from "./config.js";
import { CloudLoader, mergeSaved } from "./cloud.js";
import { commit, changedRecord, replacedRecord, newRecordName } from "./write.js";
import { openEditor, openNotice } from "./editor.js";
import { transactionRecord } from "./draft.js";
import { setCleared, setVerified, draftChanges, holds, undoing, renameInStep } from "./edits.js";
import { buildHousehold, groups } from "./records.js";
import { analyze, isZeroBalanceCard } from "./calc.js";
import { el, amount, icon, kindIcons } from "./ui.js";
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

// MARK: Display choices (the app's dashboard toggles), saved in this browser

const prefsKey = "accountRegistryPrefs";
const prefs = { balancesExpanded: false, hideZeroCards: true, ...JSON.parse(localStorage.getItem(prefsKey) ?? "{}") };
function setPref(key, value) {
  prefs[key] = value;
  localStorage.setItem(prefsKey, JSON.stringify(prefs));
  renderSidebar();
  renderPage({ keepScroll: true });
}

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
    clearEdits();
    $("editor")?.close();
    $("page").replaceChildren();
    $("account-list").replaceChildren();
    showAccount("");
    signedOut();
  });
  startIdleTimer();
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
  if (!isSample) return inTurn(load);
  clearEdits();
  useSources(sample = sampleSources());
});

// MARK: Saving changes

/// Sample data's records, changed on this page only.
let sample = null;
/// Changes saved since signing in, newest last, so Undo can put them back.
let undoStack = [];
/// Transactions being saved; their buttons wait.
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
        undoStack.push({ label, payee, step: { update: changes } });
        setStatus(`${label}: saved`);
      }
    } finally {
      saving.delete(id);
      showUndo();
      redraw(button);
    }
  });
}

$("undo").addEventListener("click", () => {
  $("undo").disabled = true;
  inTurn(async () => {
    try {
      const last = undoStack.at(-1);
      if (!last || !state.model) return;
      const records = new Map(state.model.source.records.map((r) => [r.recordName, r]));
      const step = undoing(last.step, (name) => records.get(name));
      if (!step) {
        undoStack.pop();
        showError(`“${last.payee || "Transfer"}” was changed again since, so it wasn't undone`);
      } else if (await save(step, `“${last.payee || "Transfer"}”`)) {
        undoStack.pop();
        // A transaction that was added back has a new record name; earlier changes to it follow.
        last.step.remove?.forEach((record, i) => {
          for (const { step } of undoStack) renameInStep(step, record.recordName, last.step.restoredNames[i]);
        });
        setStatus(`Undid ${last.label}`);
      }
    } finally {
      $("undo").disabled = false;
      showUndo();
      redraw();
    }
  });
});

/// Adds a transaction from the New Transaction form. It keeps its record name when trying again
/// after a failure, so a save that went through without word back isn't added twice.
function openNewTransaction() {
  const recordName = newRecordName();
  openEditor({
    model: state.model,
    account: currentRoute().account,
    onSave: (draft) => new Promise((resolve) => inTurn(async () => {
      try {
        const account = state.model?.accounts.find((a) => a.id === draft.accountID && !a.isClosed);
        if (!account) return resolve("That account was closed or removed on another device. Choose another one.");
        const record = transactionRecord(draft, account, recordName);
        hideError();
        setStatus("Saving…");
        await add(record);
        if (!state.model) return resolve(null); // Signed out meanwhile.
        undoStack.push({ label: "Add Transaction", payee: draft.payee.trim(), step: { create: [record] } });
        showUndo();
        setStatus("Transaction added");
        resolve(null);
      } catch (error) {
        console.error("Couldn't add the transaction", error);
        setStatus("");
        resolve(`This wasn't saved (${error.message || error.code || "no answer from iCloud"}). Check your connection and choose Save again; it won't be added twice.`);
      }
    })),
  });
}
$("new-transaction").addEventListener("click", openNewTransaction);

/// Opens a transaction to edit or delete it.
function openTransaction(transaction) {
  const { id, payee } = transaction;
  const onClose = () => (document.getElementById(`open-${id}`) ?? $("new-transaction")).focus({ preventScroll: true });
  if (transaction.peer || transaction.type === "transfer") {
    return openNotice({ title: "Edit This Transfer in the App", text: "Transfers and card payments have two sides that change together. For now, edit or delete them in the app. You can still mark them cleared or verified here.", onClose });
  }
  if (transaction.splits.length) {
    return openNotice({ title: "Edit This Split in the App", text: "This transaction is split between categories. For now, edit or delete it in the app. You can still mark it cleared or verified here.", onClose });
  }

  /// The version this form's changes are based on. iCloud refuses them if it's no longer the latest.
  let base = transaction.record;
  /// What was sent so far, in case a save went through without word back.
  const sent = [];
  let isUnsure = false;

  /// Reads the latest version after a save that failed. Null when it's safe to go on, because
  /// nobody else changed it; otherwise what happened to it.
  const catchUp = async () => {
    if (!await load()) return "offline";
    const now = state.model?.source.records.find((r) => r.recordName === id);
    if (!now) return "deleted";
    if (now.recordChangeTag !== base.recordChangeTag && !sent.some((fields) => holds(now, fields))) return "changed";
    base = now;
    return null;
  };
  const messages = {
    offline: "iCloud can’t be reached, so it isn’t clear whether this was saved. Check your connection and try again.",
    deleted: "This transaction was deleted on another device, so your change wasn’t saved. Choose Cancel to close it.",
    changed: "This transaction was changed on another device while it was open here, so your change wasn’t saved. Choose Cancel, then open it again to see the latest version.",
    again: "This wasn’t saved. Try again.",
  };

  /// Sends a step based on the latest version. Null when it's done, otherwise what went wrong.
  const send = async (step, isDone) => {
    try {
      await apply(step);
      return null;
    } catch (error) {
      if (!state.model) return null; // Signed out meanwhile.
      isUnsure = true;
      if (!error.isConflict) {
        console.error("Couldn't save the transaction", error);
        return `This wasn’t saved (${error.message || error.code || "no answer from iCloud"}). Check your connection and try again.`;
      }
      const problem = await catchUp();
      return isDone(problem) ? null : messages[problem ?? "again"];
    }
  };

  const save = async (draft) => {
    const account = state.model.accounts.find((a) => a.id === draft.accountID);
    if (!account || (account.isClosed && account.id !== transaction.account.id)) {
      return "That account was closed or removed on another device. Choose another one.";
    }
    if (isUnsure) {
      const problem = await catchUp();
      if (problem) return messages[problem];
    }
    const [change] = draftChanges(transaction, draft, account);
    // Fields an earlier try may have saved go back to how they were, unless they're still changed.
    const target = {};
    for (const key of sent.flatMap(Object.keys)) target[key] = transaction.record.fields[`CD_${key}`] ?? null;
    Object.assign(target, change?.fields);
    const fields = Object.fromEntries(Object.entries(target).filter(([key, value]) => !holds(base, { [key]: value })));
    if (Object.keys(fields).length) {
      sent.push(fields);
      const problem = await send({ update: [{ record: base, fields }] }, (found) => !found && holds(base, target));
      if (problem) return problem;
    }
    if (change && state.model) undoStack.push({ label: "Edit Transaction", payee: draft.payee.trim(), step: { update: [change] } });
    setStatus(change ? "Transaction saved" : "No changes");
    return null;
  };

  const remove = async () => {
    const problem = isUnsure ? await catchUp() : null;
    if (problem && problem !== "deleted") return messages[problem];
    if (!problem) {
      const failure = await send({ remove: [base] }, (found) => found === "deleted");
      if (failure) return failure;
    }
    if (state.model) undoStack.push({ label: "Delete Transaction", payee, step: { remove: [base], restoredNames: [newRecordName()] } });
    setStatus("Transaction deleted");
    return null;
  };

  /// Waits its turn, then does the work; the form shows the message it returns, if any.
  const whenReady = (work) => new Promise((resolve) => inTurn(async () => {
    if (!state.model) return resolve(null); // Signed out meanwhile.
    hideError();
    setStatus("Saving…");
    let problem;
    try {
      problem = await work();
    } catch (error) {
      console.error("Couldn't save the transaction", error);
      problem = `Something went wrong (${error.message}). Choose Cancel, then Refresh to see its current state.`;
    }
    if (problem) setStatus("");
    showUndo();
    resolve(problem);
  }));

  openEditor({ model: state.model, transaction, onSave: (draft) => whenReady(() => save(draft)), onDelete: () => whenReady(remove), onClose });
}

async function add(record) {
  try {
    await apply({ create: [record] });
  } catch (error) {
    if (!error.alreadyExists) throw error;
    // An earlier try did go through. Bring it up to date with the form, which may have changed.
    await load();
    const existing = state.model?.source.records.find((r) => r.recordName === record.recordName);
    if (!existing) throw error;
    const { CD_id, CD_createdAt, CD_entityName, ...fields } = record.fields;
    record.fields = { ...existing.fields, ...fields };
    await apply({ update: [{ record: existing, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.slice(3), v])) }] });
  }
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
      .map((r) => (changed.has(r.recordName) ? mergeSaved(r, changed.get(r.recordName)) : r)), ...create];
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
    // An earlier try to add it did go through.
    if (error.alreadyExists) return load();
    setStatus("");
    if (error.isConflict) {
      await load();
      showError(`${name} was changed on another device, so your change wasn't saved. The latest version is showing now; try again if it still needs the change`);
    } else {
      showError(`Couldn't save the change to ${name}. Choose Refresh to see its current state, then try again`, error);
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

/// The page from the address: #/dashboard, #/transactions, or #/account/<id>.
function currentRoute() {
  const [, page = "dashboard", id] = location.hash.split("/");
  if (page === "account" && id) {
    const account = state.model?.accounts.find((a) => a.id === decodeURIComponent(id));
    if (account) return { key: `account:${account.id}`, title: account.title, account };
  }
  if (page === "liability" && id) {
    const account = state.model?.accounts.find((a) => a.id === decodeURIComponent(id));
    if (account) return { key: `liability:${account.id}`, nav: "liabilities", title: account.title, account };
  }
  if (page === "liabilities") return { key: "liabilities", title: "Liabilities" };
  if (page === "payoff") return { key: "payoff", nav: "liabilities", title: "Payoff Plan" };
  if (page === "transactions") return { key: "all", title: "All Transactions" };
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
const routes = { dashboard: "#/dashboard", all: "#/transactions", recurring: "#/recurring", forecast: "#/forecast", insights: "#/insights", trends: "#/trends", liabilities: "#/liabilities", events: "#/events", goals: "#/goals", business: "#/business", budget: "#/budget" };

const openAccount = (account) => go(`#/account/${encodeURIComponent(account.id)}`);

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
  $("new-transaction").hidden = !state.model?.registerAccounts.length;
  if (!state.model) {
    $("page-title").textContent = "Account Registry";
    page.replaceChildren(el("section", { className: "card empty" },
      el("h3", {}, "No household found"),
      el("p", { className: "muted" }, "This Apple Account has no Account Registry data in iCloud yet. Turn on iCloud Sync in the app’s Settings, using the same Apple Account, then choose Refresh.")));
    return;
  }
  const route = currentRoute();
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
    dashboard: () => dashboardPage({ model, openAccount, openPage: (key) => go(routes[key]), prefs, setPref }),
    recurring: () => recurringPage({ model, view, setView, prefs, setPref }),
    forecast: () => forecastPage({ model, prefs, setPref }),
    events: () => eventsPage({ model, view, setView }),
    goals: () => goalsPage({ model, view, setView }),
    business: () => businessPage({ model, view, setView }),
    budget: () => budgetPage({ model, prefs, setPref }),
    insights: () => insightsPage({ model, view, setView, prefs, setPref }),
    trends: () => trendsPage({ model, view, setView, prefs, setPref }),
    liabilities: () => liabilitiesPage({ model, prefs, setPref, go }),
    payoff: () => payoffPage({ model, prefs, setPref, go }),
  };
  if (route.key.startsWith("liability:")) pages[route.key] = () => liabilityDetailPage({ model, account: route.account, prefs, go });
  try {
    page.replaceChildren((pages[route.key] ?? (() => registerPage({ model, account: route.account ?? null, view, setView, editing })))());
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
      field.setSelectionRange?.(field.value.length, field.value.length);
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
    const available = entries.filter(([key]) => routes[key]);
    if (!available.length) continue;
    if (!section(title)) continue;
    for (const [key, label, iconName] of available) list.append(navButton(key, label, iconName));
  }
  const route = currentRoute();
  for (const group of groups) {
    // $0 cards follow Hide $0 Credit Cards, unless one is open.
    const accounts = model.openAccounts.filter((a) => groupKey(a) === group.key
      && !(prefs.hideZeroCards && isZeroBalanceCard(model, a) && route.account !== a));
    if (!accounts.length) continue;
    const total = accounts.reduce((sum, a) => sum + model.balance(a).cleared, 0);
    if (!section(group.title, amount(total, "nav-amount section-total"))) continue;
    for (const account of accounts) {
      list.append(navButton(`account:${account.id}`, account.title, kindIcons[account.kind],
        amount(model.balance(account).cleared, "nav-amount")));
    }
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
  const detail = error?.reason || error?.serverErrorCode || error?.ckErrorCode || error?.message || "";
  $("error").textContent = detail ? `${message}: ${detail}` : message;
  $("error").hidden = false;
}

function hideError() { $("error").hidden = true; }

// Light and dark mode change the chart, so draw again.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (state.model) renderPage({ keepScroll: true }); });

start();
