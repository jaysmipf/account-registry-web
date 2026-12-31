// Reading the app's records from iCloud with CloudKit JS. Saving changes is in write.js.
//
// The app keeps its data with Core Data's iCloud sync, which puts every record in one zone of the
// owner's private database. Sharing a household moves it to a zone of its own there, so those are
// read too. A household shared with this Apple Account is in the shared database instead, in a
// zone the owner made. Nothing is saved in the browser; the records live in memory
// until the page closes or the person signs out.
//
// The first load reads every record. After that, a refresh asks each zone only for what changed
// since the last read (its sync token, kept in memory with the records), which takes moments.

const coreDataZone = "com.apple.coredata.cloudkit.zone";
/// The start of the name of each zone Core Data makes for something its owner shared.
const sharedByMePrefix = "com.apple.coredata.cloudkit.share.";

/// Keeps the records of each zone and where reading left off. `load(onProgress)` brings them up
/// to date and returns `sources()`; `onProgress(count)` reports records arrived so far.
export class CloudLoader {
  constructor(container) {
    this.container = container;
    /// zone key → { shared, database, zoneID, syncToken, records: Map }
    this.zones = new Map();
  }

  get hasLoaded() { return this.zones.size > 0; }

  async load(onProgress) {
    let count = 0;
    const progress = (added) => { count += added; onProgress?.(count); };
    const seen = new Set();

    const own = this.container.privateCloudDatabase;
    const ownZones = await own.fetchAllRecordZones();
    throwIfErrors(ownZones);
    for (const { zoneID } of ownZones.zones ?? []) {
      const isMain = zoneID.zoneName === coreDataZone;
      if (!isMain && !zoneID.zoneName.startsWith(sharedByMePrefix)) continue;
      const key = isMain ? "private" : `private:${zoneID.zoneName}`;
      if (await this.readZone(key, false, own, zoneID, progress, true)) seen.add(key);
    }

    try {
      const shared = this.container.sharedCloudDatabase;
      const response = await shared.fetchAllRecordZones();
      throwIfErrors(response);
      for (const zone of response.zones ?? []) {
        const key = `shared:${zone.zoneID.ownerRecordName}:${zone.zoneID.zoneName}`;
        if (await this.readZone(key, true, shared, zone.zoneID, progress, false)) seen.add(key);
      }
    } catch (error) {
      console.warn("Couldn't read households shared with this account", error);
      // Keep what was read before rather than dropping a shared household on a hiccup.
      for (const key of this.zones.keys()) if (key.startsWith("shared:")) seen.add(key);
    }
    // Zones no longer there (a household no longer shared) are dropped.
    for (const key of [...this.zones.keys()]) if (!seen.has(key)) this.zones.delete(key);
    return this.sources();
  }

  /// What's been read, by zone, with where each zone is so changes can be saved back to it.
  sources() {
    return [...this.zones].map(([key, { shared, database, zoneID, records }]) =>
      ({ key, shared, database, zoneID, records: [...records.values()] }));
  }

  /// Puts records just saved to a zone in place of the ones read before, and drops deleted ones.
  applySaved(key, saved) {
    const records = this.zones.get(key)?.records;
    for (const record of records ? saved : []) {
      if (record.deleted) records.delete(record.recordName);
      else records.set(record.recordName, mergeSaved(records.get(record.recordName), record));
    }
  }

  /// Reads a zone's changes since its last sync token (all of it the first time). False when the
  /// zone doesn't exist (an account that never turned on iCloud Sync).
  async readZone(key, shared, database, zoneID, progress, missingIsEmpty) {
    let zone = this.zones.get(key);
    try {
      await readChanges(database, zoneID, zone, progress, (state) => { zone = state; });
    } catch (error) {
      if (missingIsEmpty && error?.ckErrorCode === "ZONE_NOT_FOUND") { this.zones.delete(key); return false; }
      if (!zone?.syncToken) throw error;
      // An expired sync token or similar: read the zone again from the beginning.
      console.warn("Reading a zone again in full", error);
      zone = undefined;
      await readChanges(database, zoneID, undefined, progress, (state) => { zone = state; });
    }
    this.zones.set(key, { ...zone, shared, database, zoneID });
    return true;
  }
}

/// A saved record over the one it changed, keeping any field iCloud didn't send back, unless the
/// whole record was replaced.
export const mergeSaved = (old, { isWhole, ...saved }) =>
  ({ ...old, ...saved, fields: isWhole ? saved.fields : { ...old?.fields, ...saved.fields } });

async function readChanges(database, zoneID, previous, progress, done) {
  const records = new Map(previous?.records ?? []);
  let syncToken = previous?.syncToken;
  let moreComing = true;
  while (moreComing) {
    const response = await database.fetchRecordZoneChanges({ zoneID, syncToken });
    throwIfErrors(response);
    const zone = response.zones[0];
    for (const record of zone.records ?? []) {
      if (record.deleted) records.delete(record.recordName);
      else if (record.recordType?.startsWith("CD_")) records.set(record.recordName, record);
    }
    progress(zone.records?.length ?? 0);
    syncToken = zone.syncToken;
    moreComing = zone.moreComing;
  }
  done({ records, syncToken });
}

export function throwIfErrors(response) {
  if (response?.hasErrors) throw response.errors[0];
}
