// DANDI for the builder itself: searching dandisets, and the agent's data-exploration tools
// (metadata, file listings, NWB structure and small reads). Runs in this page, not in the sandbox.
import { RemoteH5 } from "@figlets/lib1/nwb";
import { OmeZarr, percentileRange, readNiftiHeader, niftiXformName } from "@figlets/lib1/volume";

const API = "https://api.dandiarchive.org/api";

export type VersionSummary = { version: string; name: string; asset_count: number; size: number; status?: string; modified?: string };
export type DandisetEntry = {
  identifier: string;
  created: string;
  modified: string;
  embargo_status?: string;
  contact_person?: string;
  draft_version?: VersionSummary | null;
  most_recent_published_version?: VersionSummary | null;
};

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url.startsWith("http") ? url : API + url, { signal });
  if (!r.ok) throw new Error(`DANDI API ${r.status} for ${url.replace(API, "")}`);
  return r.json() as Promise<T>;
}

/** The version a dashboard should show: the newest published one, else the draft. */
export function preferredVersion(d: DandisetEntry): VersionSummary {
  return d.most_recent_published_version ?? d.draft_version ?? { version: "draft", name: "", asset_count: 0, size: 0 };
}

export async function searchDandisets(query: string, signal?: AbortSignal): Promise<{ count: number; results: DandisetEntry[] }> {
  const q = query.trim();
  const params = new URLSearchParams({ page_size: "25", empty: "false", embargoed: "false", draft: "true", ordering: "-modified" });
  if (q) params.set("search", q);
  return get(`/dandisets/?${params}`, signal);
}

export function getDandiset(id: string, signal?: AbortSignal): Promise<DandisetEntry> {
  return get(`/dandisets/${id}/`, signal);
}

/** "000232", "DANDI:000232", "https://dandiarchive.org/dandiset/000232/0.240510.2038" → "000232" */
export function parseDandisetId(text: string): string | null {
  const m = /(?:dandiset\/|DANDI:\s*|^\s*)(\d{6})\b/i.exec(text.trim());
  return m ? m[1] : null;
}

export function fmtBytes(b: number): string {
  if (!Number.isFinite(b)) return "–";
  const u = ["B", "kB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (b >= 1000 && i < u.length - 1) {
    b /= 1000;
    i++;
  }
  return `${b < 10 && i ? b.toFixed(1) : Math.round(b)} ${u[i]}`;
}

// ---- agent tools ----

/** The dandiset's metadata, trimmed to what helps design a dashboard. */
export async function dandisetInfoText(id: string, version: string): Promise<string> {
  const m = await get<Record<string, any>>(`/dandisets/${id}/versions/${version}/`);
  const s = m.assetsSummary ?? {};
  const names = (xs: any[] | undefined) => (xs ?? []).map((x) => x?.name ?? x).filter(Boolean).join("; ");
  const lines = [
    `DANDI:${id} version ${version}`,
    `Name: ${m.name}`,
    `Description: ${String(m.description ?? "").slice(0, 4000)}`,
    `Files: ${s.numberOfFiles ?? "?"}, size: ${fmtBytes(s.numberOfBytes ?? NaN)}, subjects: ${s.numberOfSubjects ?? "?"}` +
      (s.numberOfSamples ? `, samples: ${s.numberOfSamples}` : "") +
      (s.numberOfCells ? `, cells: ${s.numberOfCells}` : ""),
    `Species: ${names(s.species)}`,
    `Approach: ${names(s.approach)}`,
    `Measurement techniques: ${names(s.measurementTechnique)}`,
    `Data standards: ${names(s.dataStandard)}`,
    `Variables measured: ${(s.variableMeasured ?? []).join("; ")}`,
    `Keywords: ${(m.keywords ?? []).join("; ")}`,
    `About: ${names(m.about)}`,
    `Contributors: ${(m.contributor ?? []).map((c: any) => `${c.name}${c.roleName?.length ? ` (${c.roleName.map((r: string) => r.replace("dcite:", "")).join(", ")})` : ""}`).join("; ")}`,
    `License: ${(m.license ?? []).join(", ")}`,
    `Related resources: ${(m.relatedResource ?? []).map((r: any) => `${String(r.relation ?? "").replace("dcite:", "")} ${r.name ?? ""} ${r.url ?? r.identifier ?? ""}`.trim()).join("; ")}`,
    m.protocol?.length ? `Protocols: ${m.protocol.join("; ")}` : "",
    m.citation ? `Citation: ${m.citation}` : "",
  ];
  return lines.filter((l) => l && !/: $/.test(l)).join("\n");
}

export type Asset = { asset_id: string; path: string; size: number };

const assetCache = new Map<string, Promise<{ total: number; assets: Asset[] }>>();
function listAssets(id: string, version: string, glob: string | undefined, max: number) {
  const key = `${id}/${version}/${glob ?? ""}/${max}`;
  let p = assetCache.get(key);
  if (!p) {
    p = (async () => {
      const assets: Asset[] = [];
      let total = 0;
      let url: string | null = `/dandisets/${id}/versions/${version}/assets/?page_size=1000&order=path${glob ? `&glob=${encodeURIComponent(glob)}` : ""}`;
      while (url && assets.length < max) {
        const j: { count: number; next: string | null; results: Asset[] } = await get(url);
        total = j.count;
        assets.push(...j.results);
        url = j.next;
      }
      return { total, assets: assets.slice(0, max) };
    })();
    p.catch(() => assetCache.delete(key));
    assetCache.set(key, p);
  }
  return p;
}

/** A summary of the files (counts by extension, subjects, sessions) and a sample of paths with ids. */
export async function listAssetsText(id: string, version: string, opts: { glob?: string; limit?: number }): Promise<string> {
  const limit = Math.min(Math.max(opts.limit ?? 60, 1), 500);
  const { total, assets } = await listAssets(id, version, opts.glob, 5000);
  const byExt = new Map<string, { n: number; bytes: number }>();
  const subjects = new Set<string>();
  const sessions = new Set<string>();
  for (const a of assets) {
    const name = a.path.split("/").pop() ?? "";
    const ext = /(\.nwb\.zarr|\.ome\.zarr|\.nii\.gz|\.[A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? "(none)";
    const e = byExt.get(ext) ?? { n: 0, bytes: 0 };
    e.n++;
    e.bytes += a.size;
    byExt.set(ext, e);
    const sub = /sub-([^_/]+)/.exec(a.path)?.[1];
    const ses = /ses-([^_/.]+)/.exec(a.path)?.[1];
    if (sub) subjects.add(sub);
    if (sub && ses) sessions.add(`${sub}/${ses}`);
  }
  const sizes = assets.map((a) => a.size).sort((x, y) => x - y);
  const lines = [
    `${total} files${opts.glob ? ` matching ${opts.glob}` : ""}${assets.length < total ? ` (summary of the first ${assets.length})` : ""}.`,
    `By extension: ${[...byExt].map(([ext, e]) => `${ext} ${e.n} (${fmtBytes(e.bytes)})`).join(", ")}`,
    subjects.size ? `Subjects (sub-…): ${subjects.size}${subjects.size <= 30 ? ` [${[...subjects].join(", ")}]` : ""}` : "No sub-… entities in paths.",
    sessions.size ? `Subject/session pairs (ses-…): ${sessions.size}` : "",
    sizes.length ? `File size: min ${fmtBytes(sizes[0])}, median ${fmtBytes(sizes[sizes.length >> 1])}, max ${fmtBytes(sizes[sizes.length - 1])}` : "",
    "",
    `First ${Math.min(limit, assets.length)} files (asset_id  size  path):`,
    ...spread(assets, limit).map((a) => `${a.asset_id}  ${fmtBytes(a.size)}  ${a.path}`),
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/** Up to n items spread over the list (first ones, then evenly), so a sample covers several subjects. */
function spread<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const h = Math.ceil(n / 2);
  const rest = n - h;
  const out = xs.slice(0, h);
  const step = (xs.length - h) / rest;
  for (let i = 0; i < rest; i++) out.push(xs[h + Math.floor(i * step)]);
  return out;
}

export async function assetMetaText(assetId: string): Promise<string> {
  const m = await get<Record<string, unknown>>(`/assets/${assetId}/`);
  delete (m as any).digest;
  delete (m as any).contentUrl;
  const text = JSON.stringify(m, null, 1);
  return text.length > 12000 ? text.slice(0, 12000) + "\n…(truncated)" : text;
}

// ---- NWB files, read with figlets' RemoteH5 (range requests in workers) ----

const files = new Map<string, Promise<RemoteH5>>();

async function resolveAsset(dandisetId: string, version: string, ref: string): Promise<string> {
  if (/^[0-9a-f-]{36}$/i.test(ref)) return ref;
  const { assets } = await listAssets(dandisetId, version, ref, 2);
  if (!assets.length) throw new Error(`No file matches "${ref}". Pass an asset_id from dandi_list_assets.`);
  return assets[0].asset_id;
}

/** A file in a dandiset by asset id, exact path or glob (the first match). */
export async function findAsset(dandisetId: string, version: string, ref: string): Promise<Asset> {
  if (/^[0-9a-f-]{36}$/i.test(ref)) {
    const m = await get<{ path?: string; contentSize?: number }>(`/assets/${ref}/`);
    return { asset_id: ref, path: m.path ?? ref, size: m.contentSize ?? 0 };
  }
  const { assets } = await listAssets(dandisetId, version, ref, 2);
  if (!assets.length) throw new Error(`No file in DANDI:${dandisetId} matches "${ref}". Use dandi_list_assets to find its path or asset_id.`);
  return assets[0];
}

function openNwb(assetId: string): Promise<RemoteH5> {
  let p = files.get(assetId);
  if (!p) {
    p = (async () => {
      const m = await get<{ contentUrl?: string[]; contentSize?: number; path?: string }>(`/assets/${assetId}/`);
      if (m.path && !m.path.endsWith(".nwb")) throw new Error(`${m.path} is not an HDF5 NWB file.`);
      const url = (m.contentUrl ?? []).find((u) => u.includes("s3.amazonaws.com")) ?? m.contentUrl?.[0];
      if (!url) throw new Error("The asset has no download URL.");
      const h5 = new RemoteH5(url, m.contentSize ?? 0, 4); // 4 workers: exploration reads many small things at once
      await h5.opened;
      return h5;
    })();
    p.catch(() => files.delete(assetId));
    files.set(assetId, p);
    // keep at most a few files open
    if (files.size > 4) {
      const [oldest] = files.keys();
      files.get(oldest)?.then((h) => h.close(), () => {});
      files.delete(oldest);
    }
  }
  return p;
}

function attrText(v: unknown): string {
  if (typeof v === "string") return v.length > 120 ? v.slice(0, 117) + "…" : v;
  if (typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const arr = Array.from(v as ArrayLike<unknown>);
    return `[${arr.slice(0, 6).map(attrText).join(", ")}${arr.length > 6 ? ", …" : ""}]`;
  }
  return v === null || v === undefined ? "" : "{…}";
}

/**
 * The structure of an NWB file: groups (with neurodata_type and description), datasets (shape, dtype,
 * unit / conversion / rate where set), down to `depth` levels below `root`, at most `maxNodes` entries.
 */
export async function nwbTreeText(dandisetId: string, version: string, ref: string, root = "/", depth = 4, maxNodes = 400): Promise<string> {
  const assetId = await resolveAsset(dandisetId, version, ref);
  const h5 = await openNwb(assetId);
  const out: string[] = [`NWB file ${assetId}${ref !== assetId ? ` (${ref})` : ""}, from ${root}:`];
  let count = 0;
  const SKIP_DEEP = /^\/(specifications|general\/(devices|extracellular_ephys\/[^/]+|optophysiology\/[^/]+))$/;
  // Long runs of siblings (e.g. 200 TimeSeries named trial_0…trial_199) are summarised after a few.
  const MAX_CHILDREN = 15;
  const SHOWN = 5;
  const walk = async (path: string, level: number, isTable: boolean) => {
    if (count >= maxNodes) return;
    let keys: string[];
    try {
      keys = await h5.keys(path);
    } catch {
      return;
    }
    const indent = "  ".repeat(level);
    const limit = isTable ? 80 : MAX_CHILDREN;
    const shown = keys.length > limit ? keys.slice(0, SHOWN) : keys;
    // this level's metadata all at once (the workers run them in parallel), then walk in order
    const infos = await Promise.all(shown.map((k) => h5.info(path === "/" ? `/${k}` : `${path}/${k}`).catch(() => null)));
    for (const [ki, k] of shown.entries()) {
      if (count >= maxNodes) {
        out.push(`${indent}… (stopped after ${maxNodes} entries; call again with a deeper root)`);
        return;
      }
      const p = path === "/" ? `/${k}` : `${path}/${k}`;
      const info = infos[ki];
      count++;
      const a = (info?.attrs ?? {}) as Record<string, unknown>;
      const desc = typeof a.description === "string" && a.description && a.description !== "no description" ? ` "${attrText(a.description)}"` : "";
      if (info?.kind === "dataset") {
        const extras = ["unit", "conversion", "rate", "resolution", "starting_time"]
          .filter((key) => a[key] !== undefined)
          .map((key) => `${key}=${attrText(a[key])}`);
        out.push(`${indent}${k}  [${(info.shape ?? []).join("×") || "scalar"}] ${info.dtype ?? ""}${extras.length ? " " + extras.join(" ") : ""}${desc}`);
      } else {
        const type = typeof a.neurodata_type === "string" ? ` (${a.neurodata_type})` : "";
        const hasCols = Array.isArray(a.colnames) || ArrayBuffer.isView(a.colnames);
        const cols = hasCols ? ` columns: ${Array.from(a.colnames as ArrayLike<string>).join(", ")}` : "";
        const deeper = level + 1 < depth && !SKIP_DEEP.test(p);
        out.push(`${indent}${k}/${type}${desc}${cols}${deeper ? "" : " …"}`);
        if (deeper) await walk(p, level + 1, hasCols);
      }
    }
    if (shown.length < keys.length) {
      const rest = keys.slice(shown.length);
      out.push(`${indent}… and ${rest.length} more like these (${rest.slice(0, 2).join(", ")} … ${rest[rest.length - 1]}); pass root="${path === "/" ? "" : path}/<name>" to look inside one`);
    }
  };
  await walk(root === "/" ? "/" : root.replace(/\/+$/, ""), 0, false);
  return out.join("\n");
}

/** Read (part of) one dataset: scalars and strings fully, arrays the first `count` elements (or a slice). */
export async function nwbReadText(dandisetId: string, version: string, ref: string, path: string, start = 0, count = 20): Promise<string> {
  const assetId = await resolveAsset(dandisetId, version, ref);
  const h5 = await openNwb(assetId);
  const info = await h5.info(path);
  if (!info) throw new Error(`${path} not found in the file.`);
  if (info.kind !== "dataset") {
    const keys = await h5.keys(path);
    return `${path} is a group (${String(info.attrs?.neurodata_type ?? "")}) with: ${keys.join(", ")}\nattributes: ${Object.entries(info.attrs ?? {}).map(([k, v]) => `${k}=${attrText(v)}`).join("; ")}`;
  }
  const shape = info.shape ?? [];
  const n = Math.min(Math.max(count, 1), 500);
  const rows = shape.length ? shape[0] : 1;
  const slice: [number, number] | undefined = shape.length ? [Math.min(start, rows), Math.min(start + n, rows)] : undefined;
  const r = await h5.read(path, slice ? { slice } : {});
  const v = r.value as unknown;
  let text: string;
  if (typeof v === "string" || typeof v === "number" || typeof v === "bigint" || typeof v === "boolean") text = String(v);
  else if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const arr = Array.from(v as ArrayLike<unknown>);
    const cols = shape.length > 1 ? shape.slice(1).reduce((a, b) => a * b, 1) : 1;
    text =
      cols > 1
        ? Array.from({ length: Math.ceil(arr.length / cols) }, (_, i) => arr.slice(i * cols, i * cols + Math.min(cols, 16)).map(attrText).join(", ") + (cols > 16 ? ", …" : "")).join("\n")
        : arr.map(attrText).join(", ");
  } else text = JSON.stringify(v)?.slice(0, 4000) ?? String(v);
  const attrs = Object.entries(info.attrs ?? {}).map(([k, val]) => `${k}=${attrText(val)}`).join("; ");
  return `${path}  shape [${shape.join("×") || "scalar"}] ${info.dtype ?? ""}${slice ? `, rows ${slice[0]}–${slice[1] - 1}` : ""}\nattributes: ${attrs || "(none)"}\nvalues:\n${text.slice(0, 8000)}`;
}

// ---- images: OME-Zarr and NIfTI (figlets' volume module) ----

async function assetUrl(dandisetId: string, version: string, ref: string): Promise<{ assetId: string; url: string; path: string; size: number }> {
  const assetId = await resolveAsset(dandisetId, version, ref);
  const m = await get<{ contentUrl?: string[]; contentSize?: number; path?: string }>(`/assets/${assetId}/`);
  const url = (m.contentUrl ?? []).find((u) => u.includes("s3.amazonaws.com")) ?? m.contentUrl?.[0];
  if (!url) throw new Error("The asset has no download URL.");
  return { assetId, url, path: m.path ?? ref, size: m.contentSize ?? 0 };
}

const fmtN = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(3) : x.toPrecision(3));

/** An OME-Zarr image's format, axes, pyramid and channels, plus intensity statistics of its coarsest level. */
export async function zarrInfoText(dandisetId: string, version: string, ref: string): Promise<string> {
  const a = await assetUrl(dandisetId, version, ref);
  const img = await OmeZarr.open(a.url);
  const m = img.meta;
  const sp = img.spatialAxes;
  const lines = [
    `${a.path} (asset ${a.assetId}, ${fmtBytes(a.size)})`,
    `URL: ${m.url}  (dandiZarrUrl(asset.zarr) gives the same)`,
    `Format: OME-NGFF ${m.omeVersion}, Zarr v${m.zarrVersion}${m.name ? `, name "${m.name}"` : ""}`,
    `Axes: ${m.axes.map((x) => `${x.name} (${x.type ?? "?"}${x.unit ? `, ${x.unit}` : ""})`).join(", ")}`,
    `Physical extent: ${sp.map((i) => { const [lo, hi] = img.extent(i); return `${m.axes[i].name} ${fmtN(lo)}..${fmtN(hi)}`; }).join(", ")}`,
    `Levels (${m.levels.length}):`,
    ...m.levels.map((l, i) => `  ${i}: shape ${l.shape.join("x")} ${l.dtype}, voxel ${l.scale.map(fmtN).join("x")}, chunks ${l.chunks.join("x")}${l.shards ? ` in shards ${l.shards.join("x")}` : ""}, ${l.codecs.join(" > ")}`),
    m.channels.length > 1 || m.channels[0]?.window ? `Channels: ${m.channels.map((c) => `${c.label} #${c.color}${c.window && Number.isFinite(c.window.start) && Number.isFinite(c.window.end) ? ` window ${c.window.start}..${c.window.end}` : ""}`).join("; ")}` : "",
    m.extraTransforms ? `Other coordinate transforms: ${JSON.stringify(m.extraTransforms).slice(0, 600)}` : "",
  ];
  const coarse = m.levels.length - 1;
  const n = m.levels[coarse].shape.reduce((x, y) => x * y, 1);
  if (n <= 8e6) {
    try {
      const sel = m.levels[coarse].shape.map((_, i) => (sp.includes(i) ? null : 0));
      const { data } = await img.read(coarse, sel);
      let min = Infinity, max = -Infinity, zeros = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Number(data[i]);
        if (v < min) min = v;
        if (v > max) max = v;
        if (v === 0) zeros++;
      }
      const q = (p: number) => percentileRange(data, p, p, false)[0];
      lines.push(
        `Intensities at level ${coarse}${sp.length < m.axes.length ? " (first time point / channel)" : ""}: min ${min}, max ${max}, ` +
          `${((100 * zeros) / data.length).toFixed(1)}% zeros; percentiles 1% ${q(0.01)}, 25% ${q(0.25)}, 50% ${q(0.5)}, 75% ${q(0.75)}, 99% ${q(0.99)}, 99.9% ${q(0.999)}`,
      );
    } catch (e) {
      lines.push(`(Could not read level ${coarse}: ${(e as Error)?.message ?? e})`);
    }
  }
  return lines.filter(Boolean).join("\n");
}

export async function niftiHeaderText(dandisetId: string, version: string, ref: string): Promise<string> {
  const a = await assetUrl(dandisetId, version, ref);
  const h = await readNiftiHeader(a.url);
  return [
    `${a.path} (asset ${a.assetId}, ${fmtBytes(a.size)}): NIfTI-${h.version}`,
    `dims ${h.dims.join("x")}, voxel ${h.pixdim.map(fmtN).join("x")} ${h.spatialUnit || "(units not set)"}${h.timeUnit ? `, time unit ${h.timeUnit}` : ""}`,
    `datatype ${h.datatype} (${h.bitpix} bits)${h.sclSlope && (h.sclSlope !== 1 || h.sclInter) ? `, scaling x${h.sclSlope}+${h.sclInter}` : ""}`,
    `qform ${niftiXformName(h.qformCode)}, sform ${niftiXformName(h.sformCode)}${h.sform ? `: ${h.sform.map((r) => `[${r.map(fmtN).join(", ")}]`).join(" ")}` : ""}`,
    h.description ? `description: ${h.description}` : "",
    "Only the header can be read in place (gzip); the voxels need the whole file. If the dandiset has the same image as OME-Zarr, view that.",
  ].filter(Boolean).join("\n");
}

/** A small text file (JSON sidecar, TSV, README…), truncated. */
export async function readTextText(dandisetId: string, version: string, ref: string, maxChars = 20000): Promise<string> {
  const assetId = await resolveAsset(dandisetId, version, ref);
  const r = await fetch(`${API}/assets/${assetId}/download/`);
  if (!r.ok) throw new Error(`HTTP ${r.status} downloading the file`);
  const n = Number(r.headers.get("content-length") ?? 0);
  if (n > 20e6) throw new Error(`The file is too large to read as text (${fmtBytes(n)}).`);
  const t = await r.text();
  return t.length > maxChars ? t.slice(0, maxChars) + `\n…(truncated; ${t.length} characters in all)` : t;
}

// ---- one-call exploration ----

/**
 * Everything the agent needs to start designing, in one call and in parallel: the dandiset's metadata,
 * a summary of its files, the structure of a few representative NWB files (spread over the listing),
 * OME-Zarr images and NIfTI headers, and the small documentation files (README, dataset_description,
 * participants, a sidecar).
 */
export async function exploreDandisetText(id: string, version: string): Promise<string> {
  const [info, files] = await Promise.all([dandisetInfoText(id, version), listAssetsText(id, version, { limit: 40 })]);
  const { assets } = await listAssets(id, version, undefined, 5000);
  const pick = <T,>(xs: T[], n: number) => (xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (n - 1))]));
  const nwb = pick(assets.filter((a) => a.path.endsWith(".nwb")), 3);
  const zarr = pick(assets.filter((a) => a.path.endsWith(".ome.zarr")), 2);
  const nii = pick(assets.filter((a) => /\.nii(\.gz)?$/.test(a.path)), 1);
  const isSidecar = (p: string) => p.includes("/") && /_\w+\.json$/.test(p); // e.g. sub-01/anat/sub-01_T2w.json
  const topDocs = assets.filter((a) => /^(README(\.\w+)?|dataset_description\.json|participants\.tsv|samples\.tsv|CHANGES)$/i.test(a.path));
  const sidecar = assets.find((a) => isSidecar(a.path));
  const docs = [...topDocs, ...(sidecar ? [sidecar] : [])].slice(0, 6);
  const settle = async (label: string, p: Promise<string>, max = 6000) => {
    try {
      const t = await p;
      return `### ${label}\n${t.length > max ? t.slice(0, max) + "\n…(truncated)" : t}`;
    } catch (e) {
      return `### ${label}\n(failed: ${(e as Error)?.message ?? e})`;
    }
  };
  const parts = await Promise.all([
    ...nwb.map((a) => settle(`NWB structure: ${a.path}`, nwbTreeText(id, version, a.asset_id, "/", 3, 160), 7000)),
    ...zarr.map((a) => settle(`OME-Zarr: ${a.path}`, zarrInfoText(id, version, a.asset_id))),
    ...nii.map((a) => settle(`NIfTI: ${a.path}`, niftiHeaderText(id, version, a.asset_id))),
    ...docs.map((a) => settle(`File: ${a.path}`, readTextText(id, version, a.asset_id, 3000), 3200)),
  ]);
  return [
    "## Dandiset", info, "", "## Files", files, "",
    parts.length ? "## Representative files (look at more with nwb_tree / zarr_info / dandi_read_text as needed)" : "",
    ...parts,
  ].join("\n");
}

/**
 * Everything to start designing a dashboard about one NWB file, in one call: its DANDI metadata, its full
 * structure, the focused object's contents and first values (if any), the other files of its session (videos…)
 * and the dandiset's description.
 */
export async function exploreFileText(id: string, version: string, assetId: string, objectPath: string): Promise<string> {
  const meta = await get<{ path?: string; contentSize?: number }>(`/assets/${assetId}/`);
  const path = meta.path ?? assetId;
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const ses = /ses-([^_/.]+)/.exec(path)?.[1];
  const section = async (label: string, p: Promise<string>, max = 8000) => {
    try {
      const t = await p;
      return `### ${label}\n${t.length > max ? t.slice(0, max) + "\n…(truncated)" : t}`;
    } catch (e) {
      return `### ${label}\n(failed: ${(e as Error)?.message ?? e})`;
    }
  };
  const objectPreview = async (): Promise<string> => {
    const h5 = await openNwb(assetId);
    const info = await h5.info(objectPath);
    if (!info) return `${objectPath} is not in this file.`;
    if (info.kind === "dataset") return nwbReadText(id, version, assetId, objectPath, 0, 10);
    const keys = await h5.keys(objectPath);
    const parts = (
      await Promise.all(
        keys.slice(0, 14).map(async (k) => {
          const p = `${objectPath.replace(/\/$/, "")}/${k}`;
          const i = await h5.info(p).catch(() => null);
          return i?.kind === "dataset" ? nwbReadText(id, version, assetId, p, 0, 5).catch((e) => `${p}: ${(e as Error).message}`) : "";
        }),
      )
    ).filter(Boolean);
    if (keys.length > 14) parts.push(`… ${keys.length - 14} more members`);
    return parts.join("\n\n") || "(no datasets directly inside; see its structure above)";
  };
  const siblings = async (): Promise<string> => {
    if (!dir) return "(the file is at the top level of the dandiset)";
    const { assets } = await listAssets(id, version, `${dir}/*`, 500);
    const same = ses ? assets.filter((a) => a.path.includes(`ses-${ses}`)) : assets;
    const shown = (same.length ? same : assets).filter((a) => a.path !== path).slice(0, 30);
    return shown.length
      ? shown.map((a) => `${a.asset_id}  ${fmtBytes(a.size)}  ${a.path}`).join("\n")
      : "(no other files in this session)";
  };
  const parts = await Promise.all([
    section("This file (DANDI metadata)", assetMetaText(assetId), 5000),
    section(`Structure of ${path}`, nwbTreeText(id, version, assetId, "/", 4, 350), 16000),
    ...(objectPath
      ? [
          section(`The focused object: ${objectPath}`, nwbTreeText(id, version, assetId, objectPath, 3, 200), 8000),
          section(`First values in ${objectPath}`, objectPreview(), 10000),
        ]
      : []),
    section(ses ? `Other files of session ${ses}` : `Other files in ${dir}/`, siblings(), 4000),
    section(`The dandiset (DANDI:${id})`, dandisetInfoText(id, version), 3000),
  ]);
  return [`## ${path} (${fmtBytes(meta.contentSize ?? NaN)})${objectPath ? `, focused on ${objectPath}` : ""}`, ...parts].join("\n\n");
}

// ---- for the new-dashboard dialog ----

/** The NWB files of a dandiset version (up to `max`), for picking one. */
export async function listNwbFiles(id: string, version: string, max = 5000): Promise<{ total: number; files: Asset[] }> {
  const { total, assets } = await listAssets(id, version, "*.nwb", max);
  return { total, files: assets };
}

export type NwbChild = { name: string; path: string; kind: string; type?: string; shape?: number[]; dtype?: string; description?: string; hasChildren: boolean };

/** The members of one group of an NWB file, with their neurodata types and shapes. */
export async function nwbChildrenOf(assetId: string, path: string): Promise<NwbChild[]> {
  const h5 = await openNwb(assetId);
  const keys = await h5.keys(path);
  return Promise.all(
    keys.map(async (k) => {
      const p = path === "/" ? `/${k}` : `${path.replace(/\/$/, "")}/${k}`;
      const info = await h5.info(p).catch(() => null);
      const a = (info?.attrs ?? {}) as Record<string, unknown>;
      return {
        name: k,
        path: p,
        kind: info?.kind ?? "group",
        type: typeof a.neurodata_type === "string" ? a.neurodata_type : undefined,
        shape: info?.shape,
        dtype: info?.dtype,
        description: typeof a.description === "string" && a.description !== "no description" ? a.description : undefined,
        hasChildren: (info?.kind ?? "group") === "group",
      };
    }),
  );
}
