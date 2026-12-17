// Installed node_modules, kept in IndexedDB as WebContainer binary snapshots (gzip-compressed), keyed by
// the project's dependencies. Opening a dashboard whose dependencies were installed before (every new
// dashboard starts from the same template) mounts the snapshot in about a second instead of running
// `npm install` (20–60 s). The newest few are kept.

const DB_NAME = "figlets-studio-deps";
const STORE = "snapshots";
const KEEP = 3;
const FORMAT = 1; // bump to drop old snapshots if their layout ever changes

type Entry = { key: string; createdAt: number; usedAt: number; bytes: number; data: Blob };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** Cache key for a package.json: its dependencies (not its name, scripts…). */
export async function depsCacheKey(pkgJson: string): Promise<string> {
  let deps = pkgJson;
  try {
    const pkg = JSON.parse(pkgJson);
    deps = JSON.stringify([pkg.dependencies ?? {}, pkg.devDependencies ?? {}]);
  } catch {
    /* hash the raw text */
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${FORMAT}|${deps}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const gzip = (data: Uint8Array) => new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
const gunzip = async (blob: Blob) => new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

/** The snapshot for this key, or null. */
export async function loadDeps(key: string): Promise<Uint8Array | null> {
  const e = await run<Entry | undefined>("readonly", (s) => s.get(key));
  if (!e) return null;
  run("readwrite", (s) => s.put({ ...e, usedAt: Date.now() })).catch(() => {});
  return gunzip(e.data);
}

/** Store a snapshot (compressed), keeping only the most recently used few. */
export async function saveDeps(key: string, snapshot: Uint8Array): Promise<void> {
  const data = await gzip(snapshot);
  const now = Date.now();
  await run("readwrite", (s) => s.put({ key, createdAt: now, usedAt: now, bytes: data.size, data } satisfies Entry));
  const all = await run<Entry[]>("readonly", (s) => s.getAll());
  const old = all.sort((a, b) => b.usedAt - a.usedAt).slice(KEEP);
  for (const e of old) await run("readwrite", (s) => s.delete(e.key));
}

/** Forget every cached install (e.g. if one seems broken). */
export async function clearDeps(): Promise<void> {
  await run("readwrite", (s) => s.clear());
}
