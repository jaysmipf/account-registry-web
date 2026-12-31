// Saving one open form. Everything a transaction needs (the other side of a transfer,
// split parts, a new category) is saved together or not at all, and only if nobody changed it
// since the form opened. The latest version is read right before saving to be sure of that: change
// tags alone don't notice parts the app added. When a save ends without word from iCloud, the next try first checks
// whether it went through, so nothing is saved twice.

import { newRecordName, plainReason } from "./write.js";
import { groupOf, planned, pointingAt, partNames, otherSideAlone, stepBetween, isEmpty, matches } from "./edits.js";

const messagesFor = (noun) => ({
  unread: "This wasn’t saved. iCloud can’t be reached. Check your connection, then try again.",
  offline: "iCloud can’t be reached, so it isn’t clear whether this was saved. Check your connection, then try again.",
  deleted: `This ${noun} was just deleted in the app or on another device, so your change wasn’t saved. Choose Cancel to close it.`,
  changed: `This ${noun} was just changed in the app or on another device, so your change wasn’t saved. Choose Cancel, then open it again to see the latest version.`,
  again: "This wasn’t saved. Try again.",
});

/// What every form shares: sending a change, and finding out what happened to it. The kinds of
/// form say which records belong together (`pointers`) and what they should become.
export class SaveSession {
  /// `original` has the records being edited, by name, and is empty for something new; `main` is
  /// the name of the one the rest belong to. `getModel()` is null once signed out, `apply(step)`
  /// saves to iCloud, and `load()` reads what's new and says whether that worked.
  constructor({ noun, main, original, getModel, apply, load }) {
    Object.assign(this, { noun, main, original, getModel, apply, load, messages: messagesFor(noun) });
    this.isNew = !original.size;
    this.made = new Map();
    /// The version the next save is based on.
    this.base = original;
    /// What each try would have left behind, to recognize one that did go through.
    this.sent = [];
    this.isUnsure = false;
  }

  get records() { return this.getModel()?.source.records ?? []; }

  async send(target, categories, isRemoval = false) {
    const step = stepBetween(this.base, target());
    step.create.unshift(...categories);
    if (!isEmpty(step)) {
      this.sent.push(target());
      try {
        await this.apply(step);
      } catch (error) {
        if (!this.getModel()) return {}; // Signed out meanwhile.
        this.isUnsure = true;
        if (!error.isConflict && !error.alreadyExists) {
          console.error(`Couldn't save the ${this.noun}`, error);
          return { problem: `This wasn’t saved. ${plainReason(error)}` };
        }
        const problem = await this.catchUp();
        const isGone = isRemoval && problem === "deleted";
        if (problem && !isGone) return { problem: this.messages[problem] };
        if (!matches(this.base, target())) return { problem: this.messages.again };
      }
    }
    return this.saved(target());
  }

  /// What a finished save returns: the whole change, for Undo.
  saved(target) {
    const undo = stepBetween(this.original, target);
    return isEmpty(undo) ? {} : { step: undo, parts: { of: this.main, names: partNames([...target.values()], this.main) } };
  }

  /// Reads the latest version, before a save and after one that failed. Null when it's safe to go on, because
  /// nobody else changed anything; otherwise what happened.
  async catchUp() {
    if (!await this.load()) return this.isUnsure ? "offline" : "unread";
    const names = new Set([this.base, ...this.sent].flatMap((records) => [...records.keys()]));
    for (const { recordName } of this.pointers()) if (!this.strays?.has(recordName)) names.add(recordName);
    const now = new Map(this.records.filter((r) => names.has(r.recordName)).map((r) => [r.recordName, r]));
    const isUntouched = now.size === this.base.size && [...now].every(([name, r]) => this.base.get(name)?.recordChangeTag === r.recordChangeTag);
    if (isUntouched) return null;
    const isOurs = this.sent.some((records) => matches(now, records));
    const isDeleted = !this.isNew && !now.has(this.main);
    if (isOurs || isDeleted) this.base = now;
    if (isDeleted) return "deleted";
    return isOurs ? null : "changed";
  }
}

/// Saving one open transaction form.
export class EditSession extends SaveSession {
  /// `transaction` is null for a new one.
  constructor({ transaction = null, ...rest }) {
    const names = { main: transaction?.id ?? newRecordName(), peer: transaction?.peer?.id ?? newRecordName(), categories: {} };
    super({ noun: "transaction", main: names.main, original: transaction ? groupOf(transaction) : new Map(), ...rest });
    Object.assign(this, { transaction, names });
    /// Records that already pointed at the transaction without belonging to it, from old data.
    this.strays = new Set(this.pointers().map((r) => r.recordName).filter((name) => !this.original.has(name)));
  }

  pointers() { return this.transaction || this.sent.length ? pointingAt(this.records, this.main) : []; }

  /// Saves a finished draft. Returns { problem } or, once it's saved, { step, parts }
  /// for Undo: what changed, and which split parts the transaction has now.
  async save(draft) {
    if (this.transaction || this.isUnsure) {
      const problem = await this.catchUp();
      if (problem) return { problem: this.messages[problem] };
    }
    const model = this.getModel();
    if (!model) return {};
    const isUsable = (id, was) => { const a = model.accounts.find((a) => a.id === id); return a && (!a.isClosed || a.id === was?.account.id); };
    if (!isUsable(draft.accountID, this.transaction) || (draft.type === "transfer" && !isUsable(draft.transferAccountID, this.transaction?.peer))) {
      return { problem: "That account was closed or removed on another device. Choose another one." };
    }
    const { records, categories } = planned(this, draft, model);
    return this.send(() => records, categories);
  }

  /// Deletes the transaction with its split parts, and the other side of a transfer if asked.
  async remove({ bothSides = true } = {}) {
    const problem = await this.catchUp();
    if (problem && problem !== "deleted") return { problem: this.messages[problem] };
    const left = () => (bothSides ? new Map() : otherSideAlone(this.base, this.names.main, this.names.peer));
    return this.send(left, [], true);
  }
}
