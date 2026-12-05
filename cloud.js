// Reading the app's records from iCloud with CloudKit JS. Read only: nothing is written.
//
// The app keeps its data with Core Data's iCloud sync, which puts every record in one zone of the
// owner's private database. A household shared with this Apple Account is in the shared database
// instead, in a zone the owner made. Nothing is saved in the browser; the records live in memory
// until the page closes or the person signs out.

const coreDataZone = "com.apple.coredata.cloudkit.zone";

/// Every record of the signed-in person's own household and of any household shared with them,
/// as [{ shared, records }]. `onProgress(count)` reports how many records have arrived.
export async function fetchSources(container, onProgress) {
  let count = 0;
  const progress = (added) => { count += added; onProgress?.(count); };
  const sources = [];

  const own = await fetchZone(container.privateCloudDatabase, { zoneName: coreDataZone }, progress, true);
  if (own) sources.push({ shared: false, records: own });

  try {
    const shared = container.sharedCloudDatabase;
    const response = await shared.fetchAllRecordZones();
    throwIfErrors(response);
    for (const zone of response.zones ?? []) {
      const records = await fetchZone(shared, zone.zoneID, progress, false);
      if (records) sources.push({ shared: true, records });
    }
  } catch (error) {
    console.warn("Couldn't read households shared with this account", error);
  }
  return sources;
}

/// All records in a zone, following its pages of changes from the beginning. Null when the zone
/// doesn't exist (an account that never turned on iCloud Sync).
async function fetchZone(database, zoneID, progress, missingIsEmpty) {
  const records = new Map();
  let syncToken;
  let moreComing = true;
  while (moreComing) {
    const response = await database.fetchRecordZoneChanges({ zoneID, syncToken });
    if (response.hasErrors) {
      const error = response.errors[0];
      if (missingIsEmpty && error?.ckErrorCode === "ZONE_NOT_FOUND") return null;
      throw error;
    }
    const zone = response.zones[0];
    for (const record of zone.records ?? []) {
      if (record.deleted) records.delete(record.recordName);
      else if (record.recordType?.startsWith("CD_")) records.set(record.recordName, record);
    }
    progress(zone.records?.length ?? 0);
    syncToken = zone.syncToken;
    moreComing = zone.moreComing;
  }
  return [...records.values()];
}

export function throwIfErrors(response) {
  if (response?.hasErrors) throw response.errors[0];
}
