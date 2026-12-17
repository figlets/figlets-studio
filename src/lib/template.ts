// The starting project of a dashboard: one of the folders in templates/ (each a standalone Vite app you can also
// run on its own), chosen by the dashboard's subject, with the subject and the current figlets release filled in.
import { configValues, templateOf, type Subject } from "./subject";

export type FileMap = Record<string, string>;

const RAW = import.meta.glob(
  ["../../templates/*/**/*", "!../../templates/*/node_modules/**", "!../../templates/*/dist/**", "!../../templates/*/package-lock.json"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

/** template name → its files (paths relative to the template folder) */
const TEMPLATES: Record<string, FileMap> = {};
for (const [path, content] of Object.entries(RAW)) {
  const m = /^\.\.\/\.\.\/templates\/([^/]+)\/(.+)$/.exec(path);
  if (m) (TEMPLATES[m[1]] ??= {})[m[2]] = content;
}

// ---- figlets: not on npm; versions.json names the current release (a jsDelivr URL npm can fetch in a WebContainer) ----
const FIGLETS_SITE = "https://figlets.github.io/lib1";
const FIGLETS_FALLBACK = "https://cdn.jsdelivr.net/gh/figlets/lib1@v0.4.0/releases/figlets-lib1-0.4.0.tgz";
const MIN_FIGLETS = [0, 4, 0];
let figletsUrl: Promise<string> | null = null;

function atLeast(url: string, min: number[]): boolean {
  const m = /lib1-(\d+)\.(\d+)\.(\d+)\.tgz/.exec(url) ?? /@v(\d+)\.(\d+)\.(\d+)/.exec(url);
  if (!m) return true; // e.g. figlets-lib1-latest.tgz
  const v = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
}
let figletsAt = 0;

export function figletsInstallUrl(): Promise<string> {
  if (!figletsUrl || Date.now() - figletsAt > 60_000) {
    figletsAt = Date.now();
    figletsUrl = Promise.race([
      fetch(`${FIGLETS_SITE}/versions.json`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((v: { install?: string }) => v.install || Promise.reject())
        // The templates and the agent rely on lib1 0.4.0 (dandi, volume, baked data, NwbObjectInfo): never install older.
        .then((url) => (atLeast(url, MIN_FIGLETS) ? url : Promise.reject())),
      new Promise<string>((_, reject) => setTimeout(reject, 4000)),
    ]).catch(() => FIGLETS_FALLBACK);
  }
  return figletsUrl;
}

export async function dashboardFiles(subject: Subject): Promise<FileMap> {
  const name = templateOf(subject);
  const tpl = TEMPLATES[name];
  if (!tpl) throw new Error(`No template "${name}"`);
  const files = { ...tpl };
  let cfg = files["src/dashboard.config.ts"];
  for (const [k, v] of Object.entries(configValues(subject))) cfg = cfg.replace(new RegExp(`(\\n\\s*${k}): "[^"]*"`), `$1: ${JSON.stringify(v)}`);
  files["src/dashboard.config.ts"] = cfg;
  const pkg = JSON.parse(files["package.json"]);
  pkg.name = subject.kind === "dandiset" ? `dandiset-${subject.dandisetId}-dashboard` : `dandiset-${subject.dandisetId}-file-dashboard`;
  pkg.dependencies["@figlets/lib1"] = await figletsInstallUrl();
  files["package.json"] = JSON.stringify(pkg, null, 2) + "\n";
  return files;
}
