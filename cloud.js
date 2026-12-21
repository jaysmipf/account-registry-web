// Reading the app's records from iCloud with CloudKit JS. Read only: nothing is written.
//
// The app keeps its data with Core Data's iCloud sync, which puts every record in one zone of the
// owner's private database. A household shared with this Apple Account is in the shared database
// instead, in a zone the owner made. Nothing is saved in the browser; the records live in memory
// until the page closes or the person signs out.
//
// The first load reads every record. After that, a refresh asks each zone only for what changed
// since the last read (its sync token, kept in memory with the records), which takes moments.

const coreDataZone = "com.apple.coredata.cloudkit.zone";

/// Keeps the records of each zone and where reading left off. `load(onProgress)` brings them up
/// to date and returns [{ shared, records }]; `onProgress(count)` reports records arrived so far.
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

    const own = { zoneName: coreDataZone };
    if (await this.readZone("private", false, this.container.privateCloudDatabase, own, progress, true)) seen.add("private");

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
    return [...this.zones.values()].map((zone) => ({ shared: zone.shared, records: [...zone.records.values()] }));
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
