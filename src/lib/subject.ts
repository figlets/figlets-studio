// What a dashboard is about. Each kind brings its starting template, how it is named and labelled, and the
// parts of the agent's instructions that depend on it. New kinds (data at any URL, …) are added here.

export type DandisetSubject = { kind: "dandiset"; dandisetId: string; version: string; name?: string };

/** One NWB file on DANDI (usually a session), optionally focused on one object inside it. */
export type NwbFileSubject = {
  kind: "nwb-file";
  dandisetId: string;
  version: string;
  dandisetName?: string;
  assetId: string;
  path: string;
  /** e.g. "/units"; empty or missing = the whole file. */
  objectPath?: string;
};

export type Subject = DandisetSubject | NwbFileSubject;

/** The starting template (a folder under templates/) for a subject. */
export const templateOf = (s: Subject) => (s.kind === "dandiset" ? "dandiset" : "nwb-file");

const fileName = (path: string) => path.split("/").pop() ?? path;

/** "sub-M1 ses-2" from a BIDS-style path, else the file name. */
export function sessionLabel(path: string): string {
  const name = fileName(path);
  const sub = /sub-([^_/]+)/.exec(path)?.[1];
  const ses = /ses-([^_/.]+)/.exec(path)?.[1];
  return sub ? `sub-${sub}${ses ? ` ses-${ses}` : ""}` : name.replace(/\.nwb$/, "");
}

/** A dashboard's default name. */
export function subjectTitle(s: Subject): string {
  if (s.kind === "dandiset") return s.name || `DANDI:${s.dandisetId}`;
  const file = sessionLabel(s.path);
  return s.objectPath ? `${fileName(s.objectPath)} · ${file}` : file;
}

/** One line under the name in the sidebar. */
export function subjectLabel(s: Subject): string {
  if (s.kind === "dandiset") return `DANDI:${s.dandisetId}`;
  return `DANDI:${s.dandisetId} · ${s.objectPath ? "object" : "file"}`;
}

/** What kind of dashboard, in words (for the chat and the dialog). */
export function subjectKindName(s: Subject): string {
  return s.kind === "dandiset" ? "a whole dandiset" : s.objectPath ? "one object in an NWB file" : "one NWB file";
}

/** Values for the template's src/dashboard.config.ts. */
export function configValues(s: Subject): Record<string, string> {
  if (s.kind === "dandiset") return { dandisetId: s.dandisetId, version: s.version, title: "" };
  return { dandisetId: s.dandisetId, version: s.version, assetId: s.assetId, path: s.path, objectPath: s.objectPath ?? "", title: "" };
}

/** Read the subject back from a project's src/dashboard.config.ts (e.g. after importing it from figpack). */
export function subjectFromConfig(files: Record<string, string>): Subject | null {
  const cfg = files["src/dashboard.config.ts"] ?? "";
  const get = (k: string) => new RegExp(`${k}:\\s*"([^"]*)"`).exec(cfg)?.[1];
  const dandisetId = get("dandisetId");
  if (!dandisetId) return null;
  const version = get("version") ?? "draft";
  const assetId = get("assetId");
  if (assetId) return { kind: "nwb-file", dandisetId, version, assetId, path: get("path") ?? "", objectPath: get("objectPath") ?? "" };
  return { kind: "dandiset", dandisetId, version };
}
