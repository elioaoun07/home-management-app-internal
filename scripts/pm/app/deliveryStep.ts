import type { WorkflowRun } from "./localRunModel";
import { activeOwnerStation, OWNER_STATIONS, type OwnerStation } from "./ownerStations";
import { ZONE_BY_ID, ZONE_IDS, type ZoneId } from "./stage/config";

export type DeliveryStep = { label: string; number: number; total: number } & (
  | { room: "ai"; id: ZoneId }
  | { room: "owner"; id: OwnerStation }
);

/** Use the run and immediate AI zone at the same cursor, regardless of the room being viewed. */
export function currentDeliveryStep(
  run: WorkflowRun,
  aiZone: ZoneId | null,
  cursorMissing: boolean,
): DeliveryStep | null {
  if (cursorMissing) return null;
  const owner = activeOwnerStation(run);
  if (owner) {
    const index = OWNER_STATIONS.findIndex(station => station.id === owner);
    return { room: "owner", ...OWNER_STATIONS[index], number: index + 1, total: OWNER_STATIONS.length };
  }
  if (!aiZone) return null;
  const { id, number, label } = ZONE_BY_ID[aiZone];
  return { room: "ai", id, label: label[0] + label.slice(1).toLowerCase(), number, total: ZONE_IDS.length };
}
