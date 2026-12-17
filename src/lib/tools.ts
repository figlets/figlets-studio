// The agent's tools, shared by both backends: OpenRouter (the loop runs in this page) and Claude Code
// (the local helper serves them to `claude` over MCP and relays each call here). Every tool runs in
// this tab: on the sandbox (files, shell, preview) or against the DANDI API.
import { runtime } from "./runtime";
import { formatSnapshot, interactPreview, screenshotPreview, snapshotPreview, type InteractArgs } from "./preview";
import { assetMetaText, dandisetInfoText, exploreDandisetText, exploreFileText, fmtBytes, listAssetsText, niftiHeaderText, nwbReadText, nwbTreeText, readTextText, zarrInfoText } from "./dandi";
import { bakeInPreview } from "./preview";
import { measurePage } from "./perf";
import { encodeBaked } from "@figlets/lib1/dandi";
import type { Subject } from "./subject";

export interface ToolDef {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required: string[] };
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object" as const, properties, required });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

export const TOOLS: ToolDef[] = [
  { name: "list_files", description: "List all project files (excluding node_modules and dist).", parameters: obj() },
  {
    name: "read_file",
    description: "Read a text file from the project (or from node_modules, e.g. node_modules/@figlets/lib1/docs/catalog.md).",
    parameters: obj({ path: str("Path relative to the project root, e.g. src/layout.tsx") }, ["path"]),
  },
  {
    name: "write_file",
    description: "Create or overwrite a file with the complete given content. Parent folders are created automatically.",
    parameters: obj({ path: str("Path relative to the project root"), content: str("Full file content") }, ["path", "content"]),
  },
  {
    name: "edit_file",
    description:
      "Replace one exact occurrence of old_string with new_string in a file. old_string must match exactly (including whitespace) and be unique in the file.",
    parameters: obj({ path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } }, ["path", "old_string", "new_string"]),
  },
  { name: "delete_file", description: "Delete a file or folder.", parameters: obj({ path: { type: "string" } }, ["path"]) },
  {
    name: "run_command",
    description:
      'Run a shell command in the project root and return its output, e.g. "npx tsc --noEmit", "npm run build" or "npm install zustand". Must terminate; never start servers.',
    parameters: obj({ command: { type: "string" } }, ["command"]),
  },
  { name: "get_dev_server_logs", description: "Recent output of the running Vite dev server, plus uncaught errors and console errors from the preview page.", parameters: obj() },
  {
    name: "view_preview",
    description:
      "Look at the running dashboard in the preview: a text outline (visible text, interactive elements with refs, canvases, " +
      "recent console messages) plus a screenshot of the visible viewport when the model accepts images.",
    parameters: obj({ screenshot: { type: "boolean", description: "Include a screenshot (default true). Use false for a cheap text-only look." } }),
  },
  {
    name: "interact_preview",
    description:
      "Interact with the running dashboard, then return the updated text outline. Target an element by ref (from the latest " +
      "outline), CSS selector, or viewport x/y. With a ref, x/y are offsets inside that element (e.g. a point on a canvas).",
    parameters: obj(
      {
        action: { type: "string", enum: ["click", "type", "select", "press", "scroll", "hover"] },
        ref: str("Element ref such as e12"),
        selector: str("CSS selector (alternative to ref)"),
        x: { type: "number" },
        y: { type: "number" },
        text: str("Text to type, or the option to select (value or label)"),
        submit: { type: "boolean", description: "With type: press Enter / submit the form afterwards" },
        key: str('With press: the key, e.g. Enter, Escape, ArrowRight, " " (space)'),
        deltaY: num("With scroll: pixels to scroll down (negative = up)"),
        waitMs: num("How long to wait before reading the page again (default 500)"),
      },
      ["action"],
    ),
  },
  {
    name: "explore",
    description:
      "Start here when designing: everything about this dashboard's subject in one call. For a dandiset: its metadata, a summary of its files, the " +
      "structure of a few representative NWB files, OME-Zarr images, NIfTI headers and documentation files. For one NWB file: its DANDI metadata, " +
      "its full structure, the focused object's contents and first values (if any), the session's other files and the dandiset's description.",
    parameters: obj(),
  },
  {
    name: "bake_data",
    description:
      "Run src/bake/<name>.ts (its default export: async function bake(ctx) returning JSON-able data; typed arrays are stored compactly) " +
      "in the running app's page, and save the result as public/data/<name>.json, which panels load with useBaked(\"<name>\") from @figlets/lib1/dandi. " +
      "Use it for anything that reads many files or computes heavily (a survey of every session, per-unit statistics, histograms), so the published " +
      "dashboard loads one small file instead. Reports time, size and the shape of the result. Limits: 10 MB per file, 25 MB in all.",
    parameters: obj({ name: str("The bake module's name: src/bake/<name>.ts, letters, digits, - and _") }, ["name"]),
  },
  {
    name: "measure_performance",
    description:
      "Load a page of the dashboard fresh in the preview and report how fast it is: when each panel on screen got its content, data downloaded " +
      "(requests and bytes by kind), the slowest requests, main-thread blocking, and whether it meets the budgets. Use build: true for numbers like " +
      "the published dashboard's (builds first, ~20 s).",
    parameters: obj({
      route: str('Hash route, e.g. "#/" (default) or "#/asset/<asset_id>"'),
      build: { type: "boolean", description: "Measure the production build instead of the dev server" },
      timeout_s: num("Give up waiting after this many seconds (default 60)"),
    }),
  },
  {
    name: "dandi_dandiset_info",
    description:
      "Metadata of a dandiset version: name, description, counts, species, approaches, measurement techniques, variables measured, contributors, related papers. Defaults to this dashboard's dandiset.",
    parameters: obj({ dandiset_id: str("6-digit id; default: this dashboard's"), version: str('Version or "draft"; default: this dashboard\'s') }),
  },
  {
    name: "dandi_list_assets",
    description:
      "Summarise a dandiset's files (counts and sizes by extension, subjects, sessions) and list a sample of them with asset ids, spread across the listing. Use glob to narrow, e.g. \"sub-M1/*\" or \"*ecephys*\".",
    parameters: obj({
      glob: str("Glob over paths (optional)"),
      limit: num("How many paths to list (default 60, max 500)"),
      dandiset_id: str("default: this dashboard's"),
      version: str("default: this dashboard's"),
    }),
  },
  {
    name: "dandi_asset_info",
    description: "Full DANDI metadata of one file (subject, species, age, sex, session, approach, techniques, variables measured).",
    parameters: obj({ asset_id: str("The asset id") }, ["asset_id"]),
  },
  {
    name: "nwb_tree",
    description:
      "Structure of an NWB file on DANDI, read remotely without downloading it: groups with neurodata_type, description and table columns; datasets with shape, dtype, unit, rate. " +
      "Use it on a few representative files before designing views of their contents.",
    parameters: obj(
      {
        asset: str("asset_id (preferred) or a path/glob of this dashboard's dandiset; default: this dashboard's file, if it is about one"),
        root: str('Group to start from (default "/"), e.g. "/processing/behavior"'),
        depth: num("Levels below root (default 4)"),
      },
      [],
    ),
  },
  {
    name: "nwb_read",
    description:
      "Read a few values of one dataset of an NWB file (plus its attributes), e.g. the first trials' start times, a table column, units' spike_times_index. Keep counts small.",
    parameters: obj(
      {
        asset: str("asset_id (preferred) or a path/glob of this dashboard's dandiset; default: this dashboard's file, if it is about one"),
        path: str('Dataset path, e.g. "/intervals/trials/start_time"'),
        start: num("First row (default 0)"),
        count: num("Number of rows (default 20, max 500)"),
      },
      ["path"],
    ),
  },
  {
    name: "zarr_info",
    description:
      "An OME-Zarr image of the dandiset (asset path ends in .ome.zarr), read remotely: format (NGFF and Zarr version), axes with units, physical extent, " +
      "every resolution level (shape, dtype, voxel size, chunks, shards, compression), channels, and intensity statistics of the coarsest level (for display contrast).",
    parameters: obj({ asset: str("asset_id (preferred) or a path/glob of this dashboard's dandiset") }, ["asset"]),
  },
  {
    name: "nifti_header",
    description: "The header of a NIfTI file (.nii / .nii.gz) of the dandiset: dimensions, voxel size, data type, scaling, qform/sform orientation.",
    parameters: obj({ asset: str("asset_id (preferred) or a path/glob") }, ["asset"]),
  },
  {
    name: "dandi_read_text",
    description:
      "The text of a small file of the dandiset: BIDS sidecar JSONs (acquisition parameters), dataset_description.json, README, participants.tsv, samples.tsv, CHANGES… Truncated to max_chars.",
    parameters: obj({ asset: str("asset_id (preferred) or a path/glob"), max_chars: num("default 20000") }, ["asset"]),
  },
];

export const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

const MAX_TOOL_OUTPUT = 12_000;

function truncate(s: string, max = MAX_TOOL_OUTPUT): string {
  if (s.length <= max) return s;
  return `[…${s.length - max} earlier characters omitted…]\n` + s.slice(-max);
}

export interface ToolContext {
  dandisetId: string;
  version: string;
  /** What the dashboard is about (default: the whole dandiset). */
  subject?: Subject;
  vision?: boolean; // false: the model can't take images, so view_preview returns text only
}

export interface ToolResult {
  result: string;
  changed: boolean; // files may have changed
  image?: string; // view_preview's screenshot (JPEG data URL)
}

export async function executeTool(name: string, args: Record<string, any>, ctx: ToolContext): Promise<ToolResult> {
  const id = String(args.dandiset_id ?? ctx.dandisetId).replace(/^DANDI:/i, "");
  const version = String(args.version ?? (args.dandiset_id && args.dandiset_id !== ctx.dandisetId ? "draft" : ctx.version));
  // NWB tools default to the dashboard's own file when it is about one
  const fileAsset = ctx.subject?.kind === "nwb-file" ? ctx.subject.assetId : undefined;
  const asset = (): string => {
    const a = args.asset ?? fileAsset;
    if (!a) throw new Error("Which file? Pass asset (an asset_id from dandi_list_assets).");
    return String(a);
  };
  try {
    switch (name) {
      case "list_files":
        return { result: (await runtime.listFiles()).join("\n") || "(no files)", changed: false };
      case "read_file":
        return { result: truncate(await runtime.readFile(args.path), 100_000), changed: false };
      case "write_file":
        await runtime.writeFile(args.path, args.content ?? "");
        return { result: `Wrote ${args.path} (${(args.content ?? "").length} chars)`, changed: true };
      case "edit_file": {
        const content = await runtime.readFile(args.path);
        const count = content.split(args.old_string).length - 1;
        if (!args.old_string || count === 0) return { result: `Error: old_string not found in ${args.path}. Read the file and try again.`, changed: false };
        if (count > 1) return { result: `Error: old_string appears ${count} times in ${args.path}. Include more surrounding context.`, changed: false };
        await runtime.writeFile(args.path, content.replace(args.old_string, () => args.new_string ?? ""));
        return { result: `Edited ${args.path}`, changed: true };
      }
      case "delete_file":
        await runtime.remove(args.path);
        return { result: `Deleted ${args.path}`, changed: true };
      case "run_command": {
        const cmd = String(args.command ?? "").trim();
        if (/^(npm\s+(run\s+)?(dev|start)|npx\s+vite\s*$|vite\s*$)/.test(cmd))
          return { result: "Refused: the dev server is already running and managed for you.", changed: false };
        const { exitCode, output } = await runtime.run(cmd);
        return { result: `exit code: ${exitCode ?? "timeout"}\n${truncate(output.trim()) || "(no output)"}`, changed: true };
      }
      case "get_dev_server_logs": {
        const s = runtime.getState();
        return {
          result: `dev server status: ${s.status}${s.message ? ` (${s.message})` : ""}\n` + (truncate(runtime.getDevLog().trim(), 6000) || "(no output yet)"),
          changed: false,
        };
      }
      case "view_preview": {
        const text = formatSnapshot(await snapshotPreview());
        const wantShot = args.screenshot !== false && ctx.vision !== false;
        if (!wantShot) {
          const note = ctx.vision === false ? "\n\n(Screenshots aren't available: the current model doesn't accept images.)" : "";
          return { result: truncate(text) + note, changed: false };
        }
        try {
          const shot = await screenshotPreview();
          return { result: truncate(text) + `\n\nA screenshot (${shot.width}×${shot.height}) follows.`, changed: false, image: shot.dataUrl };
        } catch (err) {
          return { result: truncate(text) + `\n\n(Screenshot failed: ${(err as Error)?.message ?? err})`, changed: false };
        }
      }
      case "interact_preview":
        return { result: truncate(formatSnapshot(await interactPreview(args as InteractArgs))), changed: false };
      case "dandi_dandiset_info":
        return { result: await dandisetInfoText(id, version), changed: false };
      case "dandi_list_assets":
        return { result: truncate(await listAssetsText(id, version, { glob: args.glob, limit: args.limit }), 40_000), changed: false };
      case "dandi_asset_info":
        return { result: await assetMetaText(String(args.asset_id)), changed: false };
      case "nwb_tree":
        return { result: truncate(await nwbTreeText(ctx.dandisetId, ctx.version, asset(), args.root ?? "/", Number(args.depth) || 4), 40_000), changed: false };
      case "nwb_read":
        return {
          result: await nwbReadText(ctx.dandisetId, ctx.version, asset(), String(args.path), Number(args.start) || 0, Number(args.count) || 20),
          changed: false,
        };
      case "explore": {
        const s = ctx.subject;
        const text =
          s?.kind === "nwb-file"
            ? await exploreFileText(s.dandisetId, s.version, s.assetId, s.objectPath ?? "")
            : await exploreDandisetText(ctx.dandisetId, ctx.version);
        return { result: truncate(text, 60_000), changed: false };
      }
      case "bake_data":
        return await bake(String(args.name ?? ""));
      case "measure_performance":
        return {
          result: await measurePage({ route: args.route, build: !!args.build, timeoutS: Number(args.timeout_s) || undefined, singlePage: ctx.subject?.kind === "nwb-file" }),
          changed: false,
        };
      case "zarr_info":
        return { result: await zarrInfoText(ctx.dandisetId, ctx.version, String(args.asset)), changed: false };
      case "nifti_header":
        return { result: await niftiHeaderText(ctx.dandisetId, ctx.version, String(args.asset)), changed: false };
      case "dandi_read_text":
        return { result: await readTextText(ctx.dandisetId, ctx.version, String(args.asset), Math.min(Number(args.max_chars) || 20000, 100000)), changed: false };
      default:
        return { result: `Error: unknown tool "${name}"`, changed: false };
    }
  } catch (err) {
    return { result: `Error: ${(err as Error)?.message ?? String(err)}`, changed: false };
  }
}

/** Parse a tool call's JSON arguments (OpenRouter streams them as a string). */
export function parseArgs(raw: string): Record<string, any> | string {
  try {
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return `Error: arguments were not valid JSON: ${raw.slice(0, 200)}`;
  }
}

// ---- baking ----

const BAKE_FILE_MAX = 10e6;
const BAKE_TOTAL_MAX = 25e6;

/** Describe a value's shape briefly: keys, array lengths, typed array types. */
function shapeOf(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return String(v);
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}(${(v as unknown as ArrayLike<number>).length})`;
  if (Array.isArray(v)) return `Array(${v.length})${v.length && depth < 2 ? ` of ${shapeOf(v[0], depth + 1)}` : ""}`;
  if (typeof v === "object") {
    const keys = Object.keys(v as object);
    if (depth >= 2) return `{${keys.slice(0, 8).join(", ")}${keys.length > 8 ? ", …" : ""}}`;
    return `{ ${keys.slice(0, 12).map((k) => `${k}: ${shapeOf((v as Record<string, unknown>)[k], depth + 1)}`).join(", ")}${keys.length > 12 ? `, … ${keys.length - 12} more` : ""} }`;
  }
  return typeof v === "string" ? `string(${v.length})` : typeof v;
}

async function gzipSize(text: string): Promise<number> {
  try {
    const b = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    return b.size;
  } catch {
    return NaN;
  }
}

async function bake(name: string): Promise<ToolResult> {
  if (!/^[\w-]+$/.test(name)) return { result: `Error: bad name "${name}" (letters, digits, - and _ only).`, changed: false };
  try {
    await runtime.readFile(`src/bake/${name}.ts`);
  } catch {
    return { result: `Error: src/bake/${name}.ts doesn't exist. Write it first (export default async function bake(ctx) { ... return data; }).`, changed: false };
  }
  let last = 0;
  const out = await bakeInPreview(name, (p) => {
    // keep the sandbox activity line informative during long bakes
    if (p.fraction != null && Date.now() - last > 500) {
      last = Date.now();
      runtime.note(`baking ${name}: ${Math.round(p.fraction * 100)}%${p.note ? ` (${p.note})` : ""}`);
    }
  });
  runtime.note(null);
  const text = encodeBaked(out.result);
  const logs = out.logs.length ? `\nLog (last ${Math.min(30, out.logs.length)} lines):\n${out.logs.slice(-30).join("\n")}` : "";
  if (text.length > BAKE_FILE_MAX)
    return { result: `Error: the result is ${fmtBytes(text.length)}, over the ${fmtBytes(BAKE_FILE_MAX)} limit for one file. Bake less (summaries, binned data, Float32Array instead of numbers) or split it. Shape: ${shapeOf(out.result)}${logs}`, changed: false };
  const others = (await runtime.listFiles()).filter((f) => f.startsWith("public/data/") && f !== `public/data/${name}.json`);
  let total = text.length;
  for (const f of others) total += (await runtime.readFile(f)).length;
  if (total > BAKE_TOTAL_MAX)
    return { result: `Error: with this file the baked data would be ${fmtBytes(total)}, over the ${fmtBytes(BAKE_TOTAL_MAX)} limit. Shrink or remove some (public/data/).${logs}`, changed: false };
  await runtime.writeFile(`public/data/${name}.json`, text);
  const gz = await gzipSize(text);
  return {
    result:
      `Baked public/data/${name}.json in ${(out.ms / 1000).toFixed(1)} s: ${fmtBytes(text.length)}` +
      (Number.isFinite(gz) ? ` (${fmtBytes(gz)} gzipped)` : "") +
      `; all baked data ${fmtBytes(total)}.\nShape: ${shapeOf(out.result)}\nLoad it in a panel with useBaked("${name}") from @figlets/lib1/dandi.${logs}`,
    changed: true,
  };
}
