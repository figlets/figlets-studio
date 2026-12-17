// The file this dashboard is about, for any panel: its ids, and the opened NWB file (shared, opened once).
import { useNwb } from "@figlets/lib1/dandi";
import { DASHBOARD } from "./dashboard.config";

export const SUBJECT = DASHBOARD;

/** The NWB file (a figlets RemoteH5: read, tryRead, info, keys, refs), as {data, error, loading}. */
export const useFile = () => useNwb(DASHBOARD.assetId);
