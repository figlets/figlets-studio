// What this dashboard is about: one NWB file on DANDI (usually one recording session), and optionally one
// object inside it. Set when the dashboard was created.
export const DASHBOARD = {
  dandisetId: "000232",
  /** A published version such as "0.240510.2038", or "draft". */
  version: "0.240510.2038",
  assetId: "ff078cf7-71b6-47c4-9018-053099317b15",
  /** The file's path in the dandiset (empty: looked up from DANDI). */
  path: "",
  /** The object inside the file this dashboard is about, e.g. "/units" or "/processing/behavior/Position"; "" = the whole file. */
  objectPath: "",
  /** Shown in the header; empty = made from the file's subject and session. */
  title: "",
};
