// Page speed: load a dashboard page fresh in the preview (dev server, or the production build), wait until it
// settles, and turn the probe's report into a short text the agent can act on, with budgets.
import { runtime } from "./runtime";
import { navigatePreview, perfPreview, previewFrameUrl, type PerfReport } from "./preview";
import { fmtBytes } from "./dandi";

/** Targets for a dashboard page (production build; the dev server is slower). */
export const BUDGETS = {
  overviewReadyMs: 1500, // every panel on screen at load has its content
  pageReadyMs: 3000, // any other page (a file's page)
  dataBytes: 5e6, // downloaded data on first load (DANDI API, NWB, Zarr, baked files)
  dataRequests: 60,
};

const sec = (ms: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(2)} s`);

export async function measurePage(opts: { route?: string; build?: boolean; timeoutS?: number; singlePage?: boolean }): Promise<string> {
  const route = (opts.route ?? "#/").replace(/^\/?/, "");
  const before = previewFrameUrl();
  let base: string | null;
  if (opts.build) {
    const ok = await runtime.build();
    if (!ok) return "Error: the production build failed. Run \"npm run build\" to see why.";
    for (let i = 0; i < 100 && !runtime.getState().buildUrl; i++) await new Promise((r) => setTimeout(r, 200));
    base = runtime.getState().buildUrl;
  } else base = runtime.getState().previewUrl;
  if (!base) return "Error: the preview isn't running.";
  const url = `${base.replace(/\/$/, "")}/?perf=${Date.now()}${route.startsWith("#") ? route : `#${route}`}`;
  let r: PerfReport;
  try {
    await navigatePreview(url);
    r = await perfPreview((opts.timeoutS ?? 60) * 1000);
  } finally {
    // put the preview back where it was (the dev server)
    if (before && opts.build) navigatePreview(before).catch(() => {});
  }
  return formatReport(r, { build: !!opts.build, route, singlePage: !!opts.singlePage });
}

function formatReport(r: PerfReport, o: { build: boolean; route: string; singlePage: boolean }): string {
  // A dashboard about one file has one page, which opens an NWB file: it gets the file page's budget.
  const isOverview = !o.singlePage && /^#?\/?$/.test(o.route);
  const target = isOverview ? BUDGETS.overviewReadyMs : BUDGETS.pageReadyMs;
  const tracked = r.panels.some((p) => p.state !== "unknown");
  const onScreen = r.panels.filter((p) => p.onScreen);
  const deferred = r.panels.filter((p) => !p.onScreen && p.state === "deferred");
  const offscreen = r.panels.filter((p) => !p.onScreen && p.state !== "deferred");
  const readyAll = !tracked ? (r.timedOut ? Infinity : r.settledAt) : onScreen.length ? Math.max(...onScreen.map((p) => p.ready ?? Infinity)) : r.nav.load;
  const appHost = r.origin;
  const data = r.resources.filter((x) => x.host !== appHost || /\/data\/[\w-]+\.json/.test(x.url));
  const code = r.resources.filter((x) => !data.includes(x));
  const net = r.net?.total;
  const lines: string[] = [];
  lines.push(
    `Page ${o.route || "#/"} on the ${o.build ? "production build" : "dev server (slower than published: unbundled modules; use build: true for real numbers)"}` +
      (r.timedOut ? " — TIMED OUT before settling" : ""),
  );
  lines.push(`DOM ready ${sec(r.nav.domContentLoaded)}, load ${sec(r.nav.load)}; everything on screen ready at ${sec(Number.isFinite(readyAll) ? readyAll : null)}; settled at ${sec(r.settledAt)}`);
  lines.push("", `Panels on screen at load (${onScreen.length}):`);
  for (const p of [...onScreen].sort((a, b) => (b.ready ?? 1e12) - (a.ready ?? 1e12)))
    lines.push(`  ${p.id} "${p.title}": ${p.state === "ready" ? `ready at ${sec(p.ready)} (${sec((p.ready ?? 0) - (p.start ?? 0))} after mounting)` : `still ${p.state}`}`);
  if (!tracked)
    lines.push("  (These panels don't report when they're ready: the dashboard uses an older figlets. Update @figlets/lib1 to 0.3.0 or later for per-panel timing.)");
  if (deferred.length) lines.push(`Below the fold, not loaded yet (mount when scrolled near): ${deferred.map((p) => p.id).join(", ")}`);
  if (offscreen.length) lines.push(`Below the fold but loaded at once: ${offscreen.map((p) => p.id).join(", ")}${tracked ? "" : " (older figlets: no lazy panels)"}`);
  lines.push("", `Data downloaded (counted by figlets): ${net ? `${net.requests} requests, ${fmtBytes(net.bytes)}` : "not counted on this page (older figlets; NWB reads in workers don't show below)"}`);
  if (r.net) for (const [k, v] of Object.entries(r.net.byKind)) lines.push(`  ${k}: ${v.requests} requests, ${fmtBytes(v.bytes)}`);
  const byHost = new Map<string, { n: number; ms: number }>();
  for (const x of data) {
    const h = byHost.get(x.host) ?? { n: 0, ms: 0 };
    h.n++;
    h.ms = Math.max(h.ms, x.start + x.ms);
    byHost.set(x.host, h);
  }
  lines.push(`Data requests by host: ${[...byHost].map(([h, v]) => `${h} ${v.n} (last done at ${sec(v.ms)})`).join("; ") || "none"}`);
  const slow = [...data].sort((a, b) => b.ms - a.ms).slice(0, 8);
  if (slow.length) {
    lines.push("Slowest data requests:");
    for (const x of slow) lines.push(`  ${x.ms} ms from ${sec(x.start)}: ${x.url.replace(/^https?:\/\//, "").slice(0, 140)}`);
  }
  const codeBytes = code.reduce((n, x) => n + x.bytes, 0);
  lines.push(`App code and assets: ${code.length} requests${codeBytes ? `, ${fmtBytes(codeBytes)}` : ""}${o.build ? "" : " (dev server: one request per module)"}`);
  lines.push(`Main thread: ${r.longTasks.count} long tasks, ${r.longTasks.ms} ms blocked${r.heapMB ? `; JS heap ${r.heapMB} MB` : ""}`);
  // budgets
  const misses: string[] = [];
  if (!(readyAll <= target)) misses.push(`on-screen panels ready in ${sec(Number.isFinite(readyAll) ? readyAll : null)} (target ${sec(target)})`);
  if (net && net.bytes > BUDGETS.dataBytes) misses.push(`data ${fmtBytes(net.bytes)} (target ${fmtBytes(BUDGETS.dataBytes)})`);
  if (net && net.requests > BUDGETS.dataRequests) misses.push(`${net.requests} data requests (target ${BUDGETS.dataRequests})`);
  lines.push("", misses.length ? `Over budget: ${misses.join("; ")}.${o.build ? "" : " (Dev server numbers; confirm with build: true.)"}` : "Within budget.");
  return lines.join("\n");
}
