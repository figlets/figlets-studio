// Outside control (optional): Claude Code sessions the user runs themselves, in a terminal, work on the
// dashboard open in this tab. The local helper serves them an MCP endpoint (`claude mcp add` the URL it prints)
// and relays each call here; we run it like the in-page agent's own calls and show it in the chat.
//
//   claude (terminal) ──MCP──▶ helper ──ws──▶ this tab: executeTool() on the sandbox, DANDI, the preview
//
// Besides the agent's tools, outside sessions get what the chat UI otherwise does: see what is open, open or
// create a dashboard, read the guide (the in-page agent's system prompt), read the chat, write to it, publish.
import { useSyncExternalStore } from "react";
import { transcript, type ChatMessage, type ToolCall } from "./agent";
import { helper } from "./helper";
import { runtime } from "./runtime";
import { initialPrompt, systemPrompt } from "./prompt";
import { getDandiset, findAsset, preferredVersion } from "./dandi";
import { subjectLabel, subjectKindName, type Subject } from "./subject";
import { listProjects, subjectOf, type Project } from "./storage";
import { executeTool, TOOLS, TOOL_NAMES, type ToolDef } from "./tools";
import type { FigpackPublish } from "./figpack";

/** What the app lets outside sessions do (App.tsx implements it). */
export interface RemoteHost {
  current(): Project | null;
  /** The in-page agent is working, or a publish is running: changes from outside wait. */
  busy(): string | null;
  /** Bring the open dashboard into view (leave the landing page). */
  show(): void;
  open(id: string): Promise<void>;
  create(subject: Subject, name?: string): Promise<Project>;
  publish(): Promise<FigpackPublish | string>;
  /** Change the chat of dashboard `projectId` (ignored if it is no longer the open one). */
  updateMessages(projectId: string, fn: (messages: ChatMessage[]) => ChatMessage[]): void;
  filesChanged(): void;
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object" as const, properties, required });
const str = (description: string) => ({ type: "string", description });

const OWN_TOOLS: ToolDef[] = [
  {
    name: "status",
    description: "What is open in the Figlets Studio tab: the dashboard (its id, name and subject), the sandbox state, whether the tab's own agent is busy, and the latest publish.",
    parameters: obj(),
  },
  { name: "list_dashboards", description: "The dashboards saved in the tab's browser (newest first), with ids for open_dashboard.", parameters: obj() },
  {
    name: "open_dashboard",
    description: "Open a saved dashboard in the tab (by id from list_dashboards, or its exact name) and wait for its sandbox and preview.",
    parameters: obj({ id: str("Dashboard id or exact name") }, ["id"]),
  },
  {
    name: "create_dashboard",
    description:
      "Create a dashboard from the starter template and open it. Its subject is a whole dandiset, one NWB file in it (file), or one object " +
      "in that file (file + object_path). The starter has generic panels: call get_guide next, then design it.",
    parameters: obj(
      {
        dandiset_id: str('DANDI dandiset id, e.g. "000409"'),
        version: str('Version, e.g. "draft" or "0.231011.1525" (default: the latest published one, else draft)'),
        file: str("For a dashboard about one file: its asset_id or path in the dandiset (a glob picks the first match)"),
        object_path: str('For a dashboard about one object in that file: its path, e.g. "/units"'),
        name: str("Dashboard name (default: from the subject)"),
      },
      ["dandiset_id"],
    ),
  },
  {
    name: "get_guide",
    description:
      "How to work on the open dashboard: the project structure, the figlets libraries and their docs, the data tools, the environment and the " +
      "checks to run. The tab's own agent follows the same guide. Read it before changing a dashboard.",
    parameters: obj(),
  },
  {
    name: "get_chat",
    description: "The open dashboard's chat in the tab (what the user asked the tab's agent, and what was done), newest last.",
    parameters: obj({ limit: { type: "number", description: "How many messages from the end (default 30)" } }),
  },
  {
    name: "post_message",
    description: "Show a short message in the tab's chat (markdown), e.g. a summary when you finish. Your tool calls already appear there.",
    parameters: obj({ text: str("The message") }, ["text"]),
  },
  {
    name: "publish",
    description: "Build the open dashboard and publish it to figpack as a new figure (a new URL each time). Needs the user's figpack key in the tab.",
    parameters: obj(),
  },
];

export const REMOTE_TOOLS: ToolDef[] = [...OWN_TOOLS, ...TOOLS];

/** Tools that change nothing: they run even while the tab's agent is busy. */
const READS = new Set([
  "status", "list_dashboards", "get_guide", "get_chat", "list_files", "read_file", "get_dev_server_logs", "view_preview", "explore",
  "dandi_dandiset_info", "dandi_list_assets", "dandi_asset_info", "nwb_tree", "nwb_read", "zarr_info", "nifti_header", "dandi_read_text",
]);
/** Calls that appear in the chat (the rest only look). */
const SHOWN = new Set([...TOOL_NAMES, "publish"]);
const META = { backend: "external" as const, model: "Claude Code (outside the browser)" };

// ---- the user's control: allowed or paused, and what is running ----

const ALLOW_KEY = "figlets-studio:outside-allowed";
export interface OutsideState {
  /** Outside sessions may work in this tab (Settings; Stop turns it off). */
  allowed: boolean;
  /** Calls running now. */
  busy: number;
  /** When the last call came in (run or refused), or the user stopped them: ms since epoch, 0 = never. */
  lastAt: number;
}
let state: OutsideState = { allowed: readAllowed(), busy: 0, lastAt: 0 };
const listeners = new Set<() => void>();
const setState = (patch: Partial<OutsideState>) => {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
};
/** Calls in flight: each can be answered early ("stopped") while its work finishes in the background. */
const inflight = new Map<number, () => void>();

function readAllowed(): boolean {
  try {
    return localStorage.getItem(ALLOW_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setOutsideAllowed(allowed: boolean) {
  try {
    localStorage.setItem(ALLOW_KEY, allowed ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
  if (!allowed) for (const stop of [...inflight.values()]) stop();
  setState({ allowed, lastAt: allowed ? 0 : Date.now() });
}

export const useOutside = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );

const PAUSED =
  "Refused: the user paused outside Claude Code sessions in the Figlets Studio tab. Stop here and tell the user; " +
  "don't try again until they say they have resumed it (in the tab's chat, or Settings → AI).";

// ---- the link ----

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** Start taking calls from outside sessions; returns a function that stops it. */
export function startRemoteControl(host: RemoteHost): () => void {
  const announce = () => {
    try {
      helper.send({
        type: "ext_tools",
        tools: REMOTE_TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
      });
    } catch {
      /* not connected */
    }
  };
  const off = helper.onMessage((msg) => {
    if (msg.type === "connected") announce();
    else if (msg.type === "ext_call") void handle(host, msg);
  });
  if (helper.connected) announce();
  return () => {
    off();
  };
}

async function handle(host: RemoteHost, msg: { callId: number; name: string; args?: Record<string, any> }) {
  const name = String(msg.name);
  let content: Content[];
  let isError = false;
  if (!state.allowed && name !== "status") {
    setState({ lastAt: Date.now() });
    content = text(PAUSED);
    isError = true;
  } else {
    // Stop answers the call at once; the work itself (a command, a build) finishes in the background.
    const stopped = new Promise<Content[]>((resolve) => inflight.set(msg.callId, () => resolve(text(PAUSED))));
    setState({ busy: inflight.size, lastAt: Date.now() });
    try {
      content = await Promise.race([run(host, name, msg.args ?? {}), stopped]);
      isError = content[0]?.type === "text" && /^(Error|Refused)\b/.test(content[0].text);
    } catch (err) {
      content = [{ type: "text", text: `Error: ${(err as Error)?.message ?? err}` }];
      isError = true;
    } finally {
      inflight.delete(msg.callId);
      setState({ busy: inflight.size, lastAt: Date.now() });
    }
  }
  try {
    helper.send({ type: "ext_result", callId: msg.callId, content, isError });
  } catch {
    /* the helper went away */
  }
}

const text = (t: string): Content[] => [{ type: "text", text: t }];

async function run(host: RemoteHost, name: string, args: Record<string, any>): Promise<Content[]> {
  if (!REMOTE_TOOLS.some((t) => t.name === name)) return text(`Error: unknown tool "${name}".`);
  const busy = host.busy();
  if (busy && !READS.has(name)) return text(`Refused: ${busy} Wait until it finishes (status shows it), then try again.`);

  switch (name) {
    case "status":
      return text(await statusText(host));
    case "list_dashboards": {
      const list = await listProjects();
      const open = host.current()?.id;
      if (!list.length) return text("No dashboards yet. Create one with create_dashboard.");
      return text(
        list
          .map((p) => `- ${p.id}  "${p.name}"  ${p.dandisetId ? subjectLabel(subjectOf({ ...p, dandisetVersion: "" })) : ""}  updated ${new Date(p.updatedAt).toLocaleString()}${p.id === open ? "  (open)" : ""}`)
          .join("\n"),
      );
    }
    case "open_dashboard": {
      const ref = String(args.id ?? "").trim();
      const list = await listProjects();
      const p = list.find((x) => x.id === ref) ?? list.find((x) => x.name === ref);
      if (!p) return text(`Error: no dashboard "${ref}". list_dashboards shows them.`);
      await host.open(p.id);
      await waitForSandbox(p.id);
      return text(await statusText(host));
    }
    case "create_dashboard": {
      const subject = await subjectFrom(args);
      const p = await host.create(subject, typeof args.name === "string" && args.name.trim() ? args.name.trim() : undefined);
      await waitForSandbox(p.id);
      return text(`${await statusText(host)}\n\nIt has the starter template's generic panels. Call get_guide, then design it.`);
    }
    case "get_guide": {
      const p = host.current();
      if (!p) return text("No dashboard is open: open_dashboard or create_dashboard first (the guide depends on what the dashboard is about).");
      const s = subjectOf(p);
      return text(`${OUTSIDE_NOTE}\n\n${systemPrompt(s)}\n\n---\nIf the user asks you to design this dashboard from its starter, this is the brief the tab's agent gets for that:\n\n${initialPrompt(s)}`);
    }
    case "get_chat": {
      const p = host.current();
      if (!p) return text("No dashboard is open.");
      const n = Math.max(1, Math.min(Number(args.limit) || 30, 200));
      return text(transcript(p.messages.slice(-n), 30_000) || "(The chat is empty.)");
    }
  }

  const p = host.current();
  if (!p) return text("Error: no dashboard is open in the tab. Use list_dashboards and open_dashboard, or create_dashboard.");
  host.show();

  if (name === "post_message") {
    const t = String(args.text ?? "").trim();
    if (!t) return text("Error: the text is empty.");
    host.updateMessages(p.id, (m) => [...m, { role: "assistant", content: t, _meta: { ...META } }]);
    return text("Shown in the tab's chat.");
  }

  // The rest appear in the chat as tool calls, like the tab's agent's.
  // (Not while the tab's agent is busy: its turn rewrites the chat when it ends.)
  const call: ToolCall | null = SHOWN.has(name) && !busy
    ? { id: `ext-${crypto.randomUUID()}`, type: "function", function: { name, arguments: JSON.stringify(args) } }
    : null;
  if (call) host.updateMessages(p.id, (m) => addCall(m, call));
  const done = (result: string, image?: string) => {
    if (!call) return;
    host.updateMessages(p.id, (m) => {
      const next: ChatMessage[] = [...m, { role: "tool", tool_call_id: call.id, content: result }];
      if (image)
        next.push({
          role: "user",
          content: [
            { type: "text", text: "Screenshot of the preview (from view_preview):" },
            { type: "image_url", image_url: { url: image } },
          ],
          _meta: { screenshot: true },
        });
      return next;
    });
  };

  if (name === "publish") {
    const r = await host.publish().catch((e) => String((e as Error)?.message ?? e));
    const result = typeof r === "string" ? `Error: ${r}` : `Published: ${r.figureUrl}${r.sourceError ? `\n(The source wasn't included: ${r.sourceError})` : ""}`;
    done(result);
    return text(result);
  }

  if (runtime.getState().projectId !== p.id) return text("Error: the dashboard's sandbox isn't running yet. Call status and try again.");
  try {
    const { result, changed, image } = await executeTool(name, args, {
      dandisetId: p.dandisetId,
      version: p.dandisetVersion,
      subject: subjectOf(p),
      vision: true,
    });
    done(result, image);
    if (changed) host.filesChanged();
    const shot = image && /^data:([\w/+.-]+);base64,(.+)$/s.exec(image);
    return shot ? [{ type: "text", text: result }, { type: "image", data: shot[2], mimeType: shot[1] }] : text(result);
  } catch (err) {
    const result = `Error: ${(err as Error)?.message ?? err}`;
    done(result);
    return text(result);
  }
}

/** Add a call to the chat: to the outside session's latest group of calls if nothing came after it but results. */
function addCall(messages: ChatMessage[], call: ToolCall): ChatMessage[] {
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role === "tool") i--;
  const last = messages[i];
  if (last?.role === "assistant" && last._meta?.backend === "external" && !last.content && last.tool_calls?.length) {
    const next = [...messages];
    next[i] = { ...last, tool_calls: [...last.tool_calls, call] };
    return next;
  }
  return [...messages, { role: "assistant", content: null, tool_calls: [call], _meta: { ...META } }];
}

const OUTSIDE_NOTE = `NOTE: You are working from a Claude Code session outside the browser, through the figlets-studio MCP
tools; the tool names below are those tools. The user talks to you where they started you, and may also watch
the Figlets Studio tab, whose chat shows your tool calls. Where the guide says to reply with a summary and
"Next steps:", reply to the user where they talk to you (post_message can put a short note in the tab too).
The dashboard's files live in the tab's in-browser sandbox, not on this computer: use these tools (read_file,
write_file, edit_file, run_command, ...) for them, not your own file tools.`;

async function statusText(host: RemoteHost): Promise<string> {
  const p = host.current();
  const rt = runtime.getState();
  const lines: string[] = [];
  if (!p) lines.push("No dashboard is open in the tab. Use list_dashboards and open_dashboard, or create_dashboard.");
  else {
    const s = subjectOf(p);
    lines.push(`Open dashboard: "${p.name}" (id ${p.id})`);
    lines.push(`About: ${subjectKindName(s)}: DANDI:${s.dandisetId} version ${s.version}${s.kind === "nwb-file" ? `, file ${s.path} (asset ${s.assetId})${s.objectPath ? `, object ${s.objectPath}` : ""}` : s.name ? ` ("${s.name}")` : ""}`);
    lines.push(`Chat: ${p.messages.length} messages${p.messages.length ? " (get_chat shows them)" : " (the starter, not designed yet)"}`);
    const sandbox = rt.projectId !== p.id ? "starting" : rt.status === "ready" ? `ready, preview live${rt.activity ? ` (busy: ${rt.activity})` : ""}` : `${rt.status}${rt.message ? `: ${rt.message}` : ""}`;
    lines.push(`Sandbox: ${sandbox}`);
    const pub = p.publishes?.[p.publishes.length - 1];
    if (pub) lines.push(`Last published: ${pub.figureUrl} (${new Date(pub.createdAt).toLocaleString()})`);
  }
  const busy = host.busy();
  if (busy) lines.push(`Busy: ${busy} Only reads work until it finishes.`);
  if (!state.allowed) lines.push("Outside sessions: PAUSED by the user in the tab. Every other call is refused until they resume it.");
  return lines.join("\n");
}

async function waitForSandbox(projectId: string, timeoutMs = 240_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const rt = runtime.getState();
    if (rt.projectId === projectId) {
      if (rt.status === "ready") return;
      if (rt.status === "error") throw new Error(`The sandbox failed to start: ${rt.message}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("The sandbox is still starting; call status in a moment.");
}

async function subjectFrom(args: Record<string, any>): Promise<Subject> {
  const id = String(args.dandiset_id ?? "").replace(/^DANDI:/i, "").trim();
  if (!/^\d{6}$/.test(id)) throw new Error(`"${args.dandiset_id}" isn't a dandiset id (six digits, e.g. 000409).`);
  const d = await getDandiset(id);
  const pref = preferredVersion(d);
  const version = typeof args.version === "string" && args.version.trim() ? args.version.trim() : pref.version;
  const name = version === pref.version ? pref.name : d.draft_version?.name ?? pref.name;
  const file = typeof args.file === "string" ? args.file.trim() : "";
  if (!file) {
    if (args.object_path) throw new Error("object_path needs file (the NWB file it is in).");
    return { kind: "dandiset", dandisetId: id, version, name };
  }
  const asset = await findAsset(id, version, file);
  const objectPath = typeof args.object_path === "string" && args.object_path.trim() ? "/" + args.object_path.trim().replace(/^\/+|\/+$/g, "") : "";
  return { kind: "nwb-file", dandisetId: id, version, dandisetName: name, assetId: asset.asset_id, path: asset.path, objectPath };
}
