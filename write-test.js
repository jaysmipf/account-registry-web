// Step 1 of editing on the web: proves saves work, against DEVELOPMENT data only.
import { config } from "./config.js?v=2";
import { CloudLoader } from "./cloud.js?v=2";
import { commit, newRecord, changedRecord, newRecordName, field } from "./write.js?v=2";
import { today } from "./dates.js?v=2";

const $ = (id) => document.getElementById(id);
const payee = "Web Test Coffee";
/// The zone the household is in; found by `read`.
let zoneID = null;
CloudKit.configure({ containers: [{ containerIdentifier: config.containerIdentifier, environment: "development",
  apiTokenAuth: { apiToken: config.apiTokens.development, persist: true, signInButton: { id: "in" }, signOutButton: { id: "out" } } }] });
const container = CloudKit.getDefaultContainer();
const database = container.privateCloudDatabase;
const loader = new CloudLoader(container);

const results = [];
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(results.join("\n")); status("Results copied."); }
  catch { status("Couldn't copy. Select the list below and copy it instead."); }
});
const status = (text) => { $("status").textContent = text; };
// Reports carry checks and field formats only, never names or amounts.
function report(name, pass, detail = "") {
  const item = document.createElement("li");
  item.textContent = `${pass === null ? "ℹ︎" : pass ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`;
  $("log").append(item);
  results.push(item.textContent);
  $("copy").disabled = false;
}
const value = (record, key) => record?.fields?.[`CD_${key}`]?.value ?? null;
async function read() {
  await loader.load((n) => status(`Reading… ${n.toLocaleString()} items`));
  // Use the zone holding the most accounts, like the app picks its household.
  const zones = [...loader.zones.values()].filter((z) => !z.shared).map((z) => ({ zoneID: z.zoneID, records: [...z.records.values()] }));
  const accounts = (z) => z.records.filter((r) => r.recordType === "CD_Account").length;
  zones.sort((a, b) => accounts(b) - accounts(a));
  if (!zoneID) for (const z of zones) {
    const of = (type) => z.records.filter((r) => r.recordType === type).length;
    report("iCloud area", null, `${z.zoneID.zoneName.includes(".share.") ? "shared by you" : "main"}: ${of("CD_Ledger")} households, ${accounts(z)} accounts, ${of("CD_LedgerTransaction")} transactions`);
  }
  if (!zones.length) report("iCloud areas", false, "none found");
  zoneID = zones[0]?.zoneID ?? null;
  return zones[0]?.records ?? [];
}
const tests = (records) => records.filter((r) => r.recordType === "CD_LedgerTransaction" && value(r, "payee") === payee);
const shape = (record) => Object.entries(record.fields).map(([k, f]) => `${k}=${f.type}`).sort().join(" ");
async function failure(work) { try { await work(); return "saved"; } catch (error) { return error.code ?? String(error); } }

async function add() {
  const records = await read();
  if (tests(records).length) return report("A test transaction is already there; use Edit or Delete", null);
  const transactions = records.filter((r) => r.recordType === "CD_LedgerTransaction");
  const count = (id) => transactions.filter((t) => value(t, "account") === id).length;
  const account = records.filter((r) => r.recordType === "CD_Account" && value(r, "kindRaw") === "checking" && !value(r, "isClosed") && !value(r, "isManual"))
    .sort((a, b) => count(b.recordName) - count(a.recordName))[0];
  if (!account) return report("Found a checking account", false, "none in any iCloud area");
  const category = records.find((r) => r.recordType === "CD_BudgetCategory" && value(r, "ledger") === value(account, "ledger") && value(r, "kindRaw") === "expense");
  const example = transactions.find((t) => value(t, "account") === account.recordName);
  report("Development items", null, `${records.length} items, ${transactions.length} transactions`);
  if (example) report("App-made format", null, `${example.recordName.replace(/[0-9A-F]/g, "X").replace(/[0-9a-f]/g, "x")} ${shape(example)}`);

  const make = (name, fields = {}) => newRecord("LedgerTransaction", name, {
    account: field.string(account.recordName), category: category ? field.string(category.recordName) : null,
    date: field.date(today()), createdAt: field.date(new Date()), typeRaw: field.string("debit"), payee: field.string(payee),
    amountCents: field.int(-1234), isCleared: field.bool(false), needsReview: field.bool(false),
    notes: field.string(""), checkNumber: field.string(""), ...fields });
  const name = newRecordName();
  const [saved] = await commit(database, zoneID, { create: [make(name)] });
  report("Add", Boolean(saved?.recordChangeTag));
  report("Web-made format", null, shape(saved));
  report("Adding the same one again is refused", null, await failure(() => commit(database, zoneID, { create: [make(name)] })));

  const [changed] = await commit(database, zoneID, { update: [changedRecord(saved, { notes: field.string("Added on the web") })] });
  report("Change one field", Boolean(changed?.recordChangeTag));
  const stale = await failure(() => commit(database, zoneID, { update: [changedRecord(saved, { notes: field.string("Should not save") })] }));
  report("An outdated change is refused", stale !== "saved", stale);
  const orphan = newRecordName();
  const mixed = await failure(() => commit(database, zoneID, { create: [make(orphan)], update: [changedRecord(saved, { notes: field.string("Should not save") })] }));
  report("A batch with one bad change is refused", mixed !== "saved", mixed);

  const after = await read();
  const mine = tests(after);
  report("All or nothing: exactly one test transaction", mine.length === 1, `${mine.length} found`);
  const kept = mine.find((r) => r.recordName === name);
  report("Other fields kept after a one-field change", value(kept, "amountCents") === -1234 && value(kept, "account") === account.recordName && value(kept, "notes") === "Added on the web");
  const where = document.createElement("strong");
  where.textContent = `Now look in Account Registry Dev, in the account “${value(account, "name")}”, for “${payee}” at -$12.34.`;
  $("log").append(where);
}

async function edit() {
  const mine = tests(await read());
  report("Exactly one after the app synced", mine.length === 1, `${mine.length} found`);
  if (!mine[0]) return;
  report("Marked cleared in the app", null, value(mine[0], "isCleared") ? "yes" : "no");
  await commit(database, zoneID, { update: [changedRecord(mine[0], { amountCents: field.int(-5678), notes: field.string("Edited on the web") })] });
  report("Edit saved; the app should show -$56.78", true);
}

async function remove() {
  const mine = tests(await read());
  if (!mine.length) return report("No test transaction to delete", null);
  await commit(database, zoneID, { remove: mine });
  report("Deleted; it should leave the app", tests(await read()).length === 0);
}

const buttons = { add, edit, remove };
for (const [id, work] of Object.entries(buttons)) {
  $(id).addEventListener("click", async () => {
    for (const b of Object.keys(buttons)) $(b).disabled = true;
    try { await work(); } catch (error) { report(`${id} failed`, false, `${error.code ?? error.ckErrorCode ?? error.name}: ${error.message ?? error.reason ?? ""}`); }
    status("Ready.");
    for (const b of Object.keys(buttons)) $(b).disabled = false;
  });
}
function ready(user) {
  if (!user) { container.whenUserSignsIn().then(ready); return; }
  status("Signed in. Ready."); report("Signed in", true);
  for (const b of Object.keys(buttons)) $(b).disabled = false;
}
container.setUpAuth().then(ready).catch((error) => report("Sign-in setup", false, `${error.ckErrorCode ?? ""} ${error.reason ?? error}`));
