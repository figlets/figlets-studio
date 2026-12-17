// Talk to the running app in the preview iframe through the probe injected into every preview
// page (preview-probe.js). Used by the dashboard builder's agent (view_preview / interact_preview) and by
// the Claude Code bridge, so both see the same thing.

import probeSource from "./preview-probe.js?raw";

export const PREVIEW_PROBE_SCRIPT: string = probeSource;

export interface SnapshotItem {
  ref: string;
  role: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  offscreen?: boolean;
  disabled?: boolean;
  checked?: boolean;
  value?: string;
  options?: string[];
}

export interface Snapshot {
  title: string;
  url: string;
  viewport: { w: number; h: number; scrollX: number; scrollY: number; pageHeight: number };
  text: string;
  interactive: SnapshotItem[];
  canvases: { ref: string; x: number; y: number; w: number; h: number }[];
  logs: { level: string; t: number; text: string }[];
}

export interface Screenshot {
  dataUrl: string; // image/jpeg
  width: number;
  height: number;
  viewport: { w: number; h: number };
}

export interface InteractArgs {
  action: "click" | "type" | "select" | "press" | "scroll" | "hover";
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  submit?: boolean;
  deltaX?: number;
  deltaY?: number;
  waitMs?: number;
}

// ---- the preview iframe (registered by PreviewPanel) ----

let frame: HTMLIFrameElement | null = null;
export function setPreviewFrame(el: HTMLIFrameElement | null) {
  frame = el;
}
/** True once the preview iframe is mounted and pointed at the dev server. */
export const previewFrameReady = () => !!frame?.src && !!frame.contentWindow;

let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const progressHandlers = new Map<number, (p: ProbeProgress) => void>();

export type ProbeProgress = { fraction?: number; note?: string; log?: string };

window.addEventListener("message", (e) => {
  const d = e.data as { __appBuilderProbe?: string; id?: number; ok?: boolean; result?: unknown; error?: string } & ProbeProgress;
  if (!frame || e.source !== frame.contentWindow || typeof d?.id !== "number") return;
  if (d.__appBuilderProbe === "progress") {
    progressHandlers.get(d.id)?.(d);
    return;
  }
  if (d.__appBuilderProbe !== "res") return;
  progressHandlers.delete(d.id);
  const p = pending.get(d.id);
  if (!p) return;
  pending.delete(d.id);
  clearTimeout(p.timer);
  if (d.ok) p.resolve(d.result);
  else p.reject(new Error(d.error || "The preview reported an error"));
});

/** Send one request to the probe in the preview and wait for its answer. */
export function probe<T>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 15_000, onProgress?: (p: ProbeProgress) => void): Promise<T> {
  const win = frame?.contentWindow;
  if (!frame || !win || !frame.src) return Promise.reject(new Error("The preview isn't running yet."));
  let origin = "*";
  try {
    origin = new URL(frame.src).origin;
  } catch {
    /* keep "*" */
  }
  return new Promise<T>((resolve, reject) => {
    const id = ++seq;
    if (onProgress) progressHandlers.set(id, onProgress);
    const timer = setTimeout(() => {
      pending.delete(id);
      progressHandlers.delete(id);
      reject(
        new Error(
          "The preview didn't answer. It may still be loading or showing a build error; check get_dev_server_logs, " +
            "or reload the preview.",
        ),
      );
    }, timeoutMs);
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    win.postMessage({ __appBuilderProbe: "req", id, cmd, args }, origin);
  });
}

export const snapshotPreview = () => probe<Snapshot>("snapshot");

/**
 * True if the loaded preview shows nothing: no text, controls or canvases, or no probe at all (the
 * frame holds something other than the app). Seen on a first load in a fresh sandbox; a reload fixes it.
 */
export async function previewLooksBlank(): Promise<boolean> {
  try {
    const s = await probe<Snapshot>("snapshot", {}, 5000);
    return !s.text.trim() && s.interactive.length === 0 && s.canvases.length === 0;
  } catch {
    return true;
  }
}
export const screenshotPreview = async (maxWidth = 1024): Promise<Screenshot> => {
  const shot = await probe<Screenshot>("screenshot", { maxWidth }, 30_000);
  // Right after a reload (or while the tab is hidden) the viewport can be 0 px tall: the image is empty.
  if (!shot.width || !shot.height || !/^data:image\/[\w.+-]+;base64,./.test(shot.dataUrl))
    throw new Error("the preview has no visible area right now (it may still be loading); try again in a moment");
  return shot;
};
/** The preview's current URL (its iframe src), and a way to point it elsewhere and wait for the new page's probe. */
export const previewFrameUrl = () => frame?.src ?? "";
export async function navigatePreview(url: string, timeoutMs = 60_000): Promise<void> {
  if (!frame) throw new Error("The preview isn't running yet.");
  frame.src = url;
  const end = Date.now() + timeoutMs;
  await new Promise((r) => setTimeout(r, 300));
  while (Date.now() < end) {
    try {
      const { url: now } = await probe<{ url: string }>("ping", {}, 1000);
      if (now.split("#")[0] === url.split("#")[0]) return;
    } catch {
      /* still loading */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("The preview page didn't load in time.");
}

export type PerfReport = {
  url: string;
  origin: string;
  timedOut: boolean;
  settledAt: number;
  nav: { domContentLoaded: number; load: number };
  panels: { id: string; title: string; state: string; onScreen: boolean; start: number | null; ready: number | null }[];
  resources: { url: string; host: string; type: string; start: number; ms: number; bytes: number }[];
  net: { total: { requests: number; bytes: number }; byKind: Record<string, { requests: number; bytes: number }> } | null;
  longTasks: { count: number; ms: number };
  heapMB: number | null;
};
export const perfPreview = (timeoutMs = 60_000) => probe<PerfReport>("perf", { timeoutMs }, timeoutMs + 10_000);

export type BakeOutput = { result: unknown; logs: string[]; ms: number };
export const bakeInPreview = (name: string, onProgress?: (p: ProbeProgress) => void, timeoutMs = 15 * 60_000) =>
  probe<BakeOutput>("bake", { name }, timeoutMs, onProgress);

export const interactPreview = (args: InteractArgs) => probe<Snapshot>("interact", args as unknown as Record<string, unknown>, 20_000);

// ---- text form for models ----

export function formatSnapshot(s: Snapshot, opts: { logs?: boolean } = {}): string {
  const lines: string[] = [];
  const v = s.viewport;
  lines.push(`Page: ${s.title || "(untitled)"}  ${s.url}`);
  lines.push(
    `Viewport ${v.w}×${v.h}, scrolled to y=${v.scrollY} of ${v.pageHeight}px` +
      (s.canvases.length ? `; ${s.canvases.length} canvas(es)` : ""),
  );
  lines.push("", "Visible text:", s.text || "(none)");
  lines.push("", `Interactive elements (refs for interact_preview)${s.interactive.length ? "" : ": none"}`);
  for (const it of s.interactive) {
    const bits = [`[${it.ref}] ${it.role} "${it.label}"`];
    if (it.value !== undefined) bits.push(`value="${it.value}"`);
    if (it.checked !== undefined) bits.push(it.checked ? "checked" : "unchecked");
    if (it.options) bits.push(`options: ${it.options.join(" | ")}`);
    if (it.disabled) bits.push("disabled");
    bits.push(`at ${it.x},${it.y} ${it.w}×${it.h}`);
    if (it.offscreen) bits.push("(offscreen)");
    lines.push("- " + bits.join(" "));
  }
  if (s.canvases.length) {
    lines.push("", "Canvases:");
    for (const c of s.canvases) lines.push(`- [${c.ref}] at ${c.x},${c.y} ${c.w}×${c.h}`);
  }
  if (opts.logs !== false && s.logs.length) {
    lines.push("", "Recent console messages:");
    for (const l of s.logs) lines.push(`- ${l.level}: ${l.text}`);
  }
  return lines.join("\n");
}
