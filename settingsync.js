// Keeping the Settings choices the same here and in the app, through one small record in the
// signed-in person's own private iCloud database (the app's SettingsSync and SyncedSettings).
// It isn't part of the household, so sharing one never shares or overwrites anyone's choices.
//
// The record holds {"accent":{"v":"teal","t":1798736400000}, …}: each choice, and when it was
// made, in milliseconds (0 for ones from before settings synced). The latest one wins. Names and
// values must match the app's SyncedSetting. Hide Balances stays on each device.

import { commit, field } from "./write.js";
import { appearances, accents, cardTints, negativeStyles } from "./style.js";

const recordName = "app-settings";
const recordType = "AppSettings";
const stateKey = "accountRegistrySettingsSync";

const oneOf = (options) => ({ write: (value) => value, read: (text) => (options.some(([key]) => key === text) ? text : undefined) });
const yesNo = { write: String, read: (text) => ({ true: true, false: false })[text] };
/// In the app's order, so the same choice is always written the same way.
const sidebarOrder = ["liabilities", "recurring", "forecast", "goals", "events", "budget", "insights", "trends", "business"];

/// How each choice is written in iCloud. Reading one this version doesn't know gives undefined.
export const syncedSettings = {
  appearance: oneOf(appearances), accent: oneOf(accents), cardTint: oneOf(cardTints), negativeStyle: oneOf(negativeStyles),
  gradients: yesNo, compactRows: yesNo, showsCents: yesNo, showsClosedAccounts: yesNo, hideZeroCards: yesNo, sidebarHidesZeroCards: yesNo,
  sidebarHidden: {
    write: (hidden) => sidebarOrder.filter((key) => hidden.includes(key)).join(","),
    read: (text) => text.split(",").filter((key) => sidebarOrder.includes(key)),
  },
  startScreen: { write: (value) => value, read: (text) => (/^(dashboard|allTransactions|budget|forecast|account:.+)$/.test(text) ? text : undefined) },
};

const later = (a, b) => (a ?? -1) > (b ?? -1);

export class SettingsSync {
  /// `prefs` are the page's choices, `use(changes)` puts ones from iCloud to use, and
  /// `onStatus()` hears when `isWaiting` may have changed.
  constructor({ database, prefs, use, onStatus }) {
    Object.assign(this, { database, prefs, use, onStatus });
    const saved = JSON.parse(localStorage.getItem(stateKey) ?? "{}");
    /// Choices made here that iCloud doesn't have yet, and when they were made.
    this.pending = saved.pending ?? {};
    /// When iCloud's version of each was made.
    this.seen = saved.seen ?? {};
    /// Whether the last try left choices unsent.
    this.isWaiting = false;
    this.lastRead = 0;
    this.running = null;
  }

  /// Notes a choice made here and sends it a moment later.
  changed(key) {
    if (!syncedSettings[key]) return;
    // Later than what it replaces, even if another device's clock runs ahead.
    this.pending[key] = Math.max(Date.now(), (this.seen[key] ?? 0) + 1);
    this.remember();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(), 800);
  }

  /// Brings both sides up to date. Choices that can't be sent wait for the next time.
  async sync() {
    if (this.running) {
      this.needsAnother = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.needsAnother = false;
        try {
          await this.syncOnce();
          this.isWaiting = false;
        } catch (error) {
          console.warn("Settings didn't sync", error);
          this.isWaiting = Object.keys(this.pending).length > 0;
        }
      } while (this.needsAnother && !this.isStopped);
      this.running = null;
      if (!this.isStopped) this.onStatus();
    })();
    return this.running;
  }

  async syncOnce() {
    for (let attempt = 1; ; attempt++) {
      const record = await this.fetchRecord();
      if (this.isStopped) return;
      this.lastRead = Date.now();
      const cloud = entriesIn(record);
      const sent = { ...this.pending };
      const combined = { ...cloud };
      for (const [key, made] of Object.entries(sent)) {
        if (later(made, cloud[key]?.t)) combined[key] = { v: syncedSettings[key].write(this.prefs[key]), t: made };
      }
      if (Object.keys(sent).some((key) => combined[key] !== cloud[key])) {
        const fields = { settings: field.string(JSON.stringify(combined)) };
        const change = { recordType, recordName, fields };
        try {
          await commit(this.database, null, record ? { update: [{ ...change, recordChangeTag: record.recordChangeTag }] } : { create: [change] });
        } catch (error) {
          // Another device got there first; start over from its version.
          if ((error.isConflict || error.alreadyExists) && attempt < 4) continue;
          throw error;
        }
        if (this.isStopped) return;
      }
      return this.accept(combined, sent);
    }
  }

  async fetchRecord() {
    let response;
    try {
      response = await this.database.fetchRecords([recordName]);
    } catch (error) {
      response = { hasErrors: true, errors: [error] };
    }
    const error = response.hasErrors && response.errors[0];
    if (!error) return response.records?.[0] ?? null;
    if ([error.serverErrorCode, error.ckErrorCode].some((code) => ["NOT_FOUND", "UNKNOWN_ITEM"].includes(code))) return null;
    throw error;
  }

  /// Takes in what iCloud holds now. A choice changed again since `sent` keeps waiting.
  accept(cloud, sent) {
    const changes = {};
    for (const [key, { v, t }] of Object.entries(cloud)) {
      this.seen[key] = t;
      if (this.pending[key] !== sent[key]) continue;
      delete this.pending[key];
      const setting = syncedSettings[key];
      const value = typeof v === "string" ? setting?.read(v) : undefined;
      if (value !== undefined && setting.write(value) !== setting.write(this.prefs[key])) changes[key] = value;
    }
    this.remember();
    if (Object.keys(changes).length) this.use(changes);
  }

  remember() { localStorage.setItem(stateKey, JSON.stringify({ pending: this.pending, seen: this.seen })); }

  /// Signed out: the next person's choices are their own.
  stop() {
    this.isStopped = true;
    clearTimeout(this.timer);
    localStorage.removeItem(stateKey);
  }
}

function entriesIn(record) {
  try {
    const entries = JSON.parse(record?.fields?.settings?.value ?? "{}");
    return Object.fromEntries(Object.entries(entries).filter(([, entry]) => entry && typeof entry === "object"));
  } catch {
    return {};
  }
}
