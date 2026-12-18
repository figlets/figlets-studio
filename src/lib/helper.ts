// The Claude Code backend. The user runs the local helper (helper/figlets-studio-helper.mjs), which
// prints a pairing code ("<port><secret>", e.g. 51755kfxprqmtwhy). This page connects to ws://127.0.0.1:<port>, proves it knows
// the secret, and then starts agent turns: the helper runs the user's own `claude` CLI headless with only
// our tools (served to it over MCP), streams its events here, and relays each tool call for us to run.
import { closeOpenToolCalls, noteError, type AssistantMeta, type ChatMessage, type ToolCall } from "./agent";
import { executeTool, TOOLS, type ToolContext } from "./tools";

export type HelperStatus = "off" | "connecting" | "connected" | "error";

export interface HelperState {
  status: HelperStatus;
  message: string;
  code: string; // pairing code in use (remembered across reloads)
  version: string; // helper version
  claudeVersion: string | null; // `claude --version`, or null if the helper couldn't run it
  mismatch: boolean;
  /** The MCP endpoint for the user's own Claude Code sessions ("" for helpers before 0.3.0). */
  extUrl: string;
}

const STORAGE_KEY = "figlets-studio:helper-code";
const PROTOCOL = 1; // PROTOCOL in helper/figlets-studio-helper.mjs
// "<port><secret>": the secret starts with a letter, so the port is the leading digits. Helpers before 0.2.0
// printed "<port>-<secret>" (a secret that may start with a digit): still accepted.
const CODE_RE = /^\s*(\d{4,5})(?:-([a-z0-9]{6,64})|([a-z][a-z0-9]{5,63}))\s*$/i;
const RETRY_FOR_MS = 60_000;

// Built by helper/build.mjs and served with the GitHub Pages site: npx runs it with nothing to install.
export const HELPER_COMMAND = "npx -y https://figlets.github.io/figlets-studio/helper/figlets-studio-helper.tgz";
export const HELPER_COMMAND_FROM_CLONE = "node helper/figlets-studio-helper.mjs";

export function parsePairingCode(code: string): { port: number; secret: string } | null {
  const m = CODE_RE.exec(code);
  if (!m) return null;
  const port = Number(m[1]);
  return port >= 1024 && port <= 65535 ? { port, secret: m[2] ?? m[3] } : null;
}

type Listener = (msg: any) => void;

class HelperClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<() => void>();
  private messageListeners = new Set<Listener>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryUntil = 0;
  private wanted = false;

  state: HelperState = { status: "off", message: "", code: "", version: "", claudeVersion: null, mismatch: false, extUrl: "" };

  constructor() {
    try {
      this.state.code = localStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      /* storage unavailable */
    }
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;

  private set(patch: Partial<HelperState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  get connected() {
    return this.state.status === "connected" && !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  onMessage(fn: Listener) {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }

  send(msg: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("The Claude Code helper is not connected.");
    this.ws.send(JSON.stringify(msg));
  }

  /** Reconnect with the remembered code (after a reload), retrying briefly. */
  resume() {
    if (this.state.code && !this.ws) {
      this.retryUntil = Date.now() + 10_000;
      this.connect(this.state.code, true);
    }
  }

  connect(code: string, quiet = false) {
    const parsed = parsePairingCode(code);
    if (!parsed) {
      this.set({ status: "error", message: "That doesn't look like a pairing code (it looks like 51755kfxprqmtwhy)." });
      return;
    }
    this.wanted = true;
    clearTimeout(this.retryTimer);
    this.closeSocket();
    const normalized = code.trim();
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      /* storage unavailable */
    }
    this.set({ status: "connecting", message: quiet ? "Reconnecting to the helper…" : `Connecting to 127.0.0.1:${parsed.port}…`, code: normalized, mismatch: false });

    let ws: WebSocket;
    try {
      ws = new WebSocket(`ws://127.0.0.1:${parsed.port}`);
    } catch (err) {
      this.set({ status: "error", message: String((err as Error)?.message ?? err) });
      return;
    }
    this.ws = ws;
    let welcomed = false;
    let rejected = "";

    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", secret: parsed.secret, protocol: PROTOCOL }));
    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.type === "welcome") {
        welcomed = true;
        this.retryUntil = 0;
        const p = Number(msg.protocol);
        const mismatch = p !== PROTOCOL;
        this.set({
          status: "connected",
          version: String(msg.version ?? ""),
          claudeVersion: msg.claudeVersion ?? null,
          mismatch,
          extUrl: typeof msg.extUrl === "string" ? msg.extUrl : "",
          message: mismatch
            ? p < PROTOCOL
              ? "Connected, but the helper is older than this page. Stop it and start it again with the command below."
              : "Connected, but the helper is newer than this page. Reload the page."
            : msg.claudeVersion
              ? `Connected. Using ${msg.claudeVersion}${msg.useApiKey ? "" : " with your Claude login"}.`
              : `Connected, but the helper couldn't run "${msg.claude ?? "claude"}". Install Claude Code and log in, then restart the helper.`,
        });
        this.messageListeners.forEach((fn) => fn({ type: "connected" }));
      } else if (msg.type === "rejected") {
        rejected = msg.reason ?? "Rejected by the helper.";
      } else if (welcomed) {
        this.messageListeners.forEach((fn) => fn(msg));
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.messageListeners.forEach((fn) => fn({ type: "disconnected" }));
      if (!this.wanted) return;
      if (rejected || ev.code === 4001) {
        this.wanted = false;
        this.set({ status: "error", message: rejected || "Wrong pairing code." });
        return;
      }
      if (ev.code === 4002) {
        this.wanted = false;
        this.set({ status: "off", message: "Another tab connected to this helper." });
        return;
      }
      if (welcomed) this.retryUntil = Date.now() + RETRY_FOR_MS;
      if (Date.now() < this.retryUntil) {
        this.set({ status: "connecting", message: welcomed ? "Connection lost. Reconnecting…" : "Waiting for the helper…" });
        this.retryTimer = setTimeout(() => this.wanted && this.connect(normalized, true), 2500);
      } else {
        this.wanted = false;
        this.set({
          status: "error",
          message: welcomed
            ? "Disconnected. If you stopped the helper, start it again (its pairing code may change)."
            : "Couldn't reach the helper. Check that it is running, that the code is current, and that the browser was allowed to connect to this device.",
        });
      }
    };
  }

  disconnect() {
    this.wanted = false;
    clearTimeout(this.retryTimer);
    this.closeSocket();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    this.set({ status: "off", message: "", code: "", version: "", claudeVersion: null, mismatch: false, extUrl: "" });
  }

  private closeSocket() {
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, "Disconnected by the user");
  }
}

export const helper = new HelperClient();

// ---- one agent turn on Claude Code ----

export interface RunClaudeOptions {
  history: ChatMessage[]; // ends with the new user message (shown in the chat)
  prompt: string; // what Claude receives (the user message, maybe with context about earlier turns)
  system: string;
  model: string; // "" = the CLI's default
  sessionId?: string; // continue this Claude Code session
  tools: ToolContext;
  signal: AbortSignal;
  onUpdate: (messages: ChatMessage[]) => void;
  onFilesChanged: () => void;
}

const MCP_PREFIX = "mcp__dashboard__";

export async function runClaude(opts: RunClaudeOptions): Promise<{ history: ChatMessage[]; sessionId?: string }> {
  const { signal, onUpdate, onFilesChanged } = opts;
  const history = [...opts.history];
  const emit = () => onUpdate(history.map((m) => ({ ...m })));
  const meta: AssistantMeta = { backend: "claude-code", model: opts.model || "Claude Code" };
  const runId = crypto.randomUUID();
  let sessionId = opts.sessionId;
  const byMsgId = new Map<string, Extract<ChatMessage, { role: "assistant" }>>();
  const sawDeltas = new Set<string>();
  let currentId = "";
  const pendingShots: string[] = []; // screenshots to show after their tool result
  let resultError: string | null = null;
  let gotResult = false;

  const assistantFor = (id: string, model?: string) => {
    let m = byMsgId.get(id);
    if (!m) {
      m = { role: "assistant", content: "", _meta: { ...meta, model: model ?? meta.model, msgId: id } };
      byMsgId.set(id, m);
      history.push(m);
    }
    return m;
  };

  const onEvent = (e: any) => {
    switch (e.type) {
      case "system":
        if (e.subtype === "init" && e.session_id) {
          sessionId = e.session_id;
          if (e.model) meta.model = e.model;
        }
        break;
      case "stream_event": {
        const ev = e.event ?? {};
        if (ev.type === "message_start" && ev.message?.id) {
          currentId = ev.message.id;
          assistantFor(currentId, ev.message.model);
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && currentId) {
          const m = assistantFor(currentId);
          m.content = (m.content ?? "") + ev.delta.text;
          sawDeltas.add(currentId);
          emit();
        }
        break;
      }
      case "assistant": {
        const msg = e.message ?? {};
        if (!msg.id) break;
        const m = assistantFor(msg.id, msg.model);
        for (const block of msg.content ?? []) {
          if (block.type === "text" && !sawDeltas.has(msg.id)) m.content = (m.content ?? "") + block.text;
          else if (block.type === "tool_use") {
            const calls: ToolCall[] = m.tool_calls ?? [];
            if (!calls.some((c) => c.id === block.id)) {
              calls.push({
                id: block.id,
                type: "function",
                function: { name: String(block.name ?? "").replace(MCP_PREFIX, ""), arguments: JSON.stringify(block.input ?? {}) },
              });
            }
            m.tool_calls = calls;
          }
        }
        emit();
        break;
      }
      case "user": {
        for (const block of e.message?.content ?? []) {
          if (block.type !== "tool_result") continue;
          const text = Array.isArray(block.content)
            ? block.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n")
            : String(block.content ?? "");
          history.push({ role: "tool", tool_call_id: block.tool_use_id, content: text || (block.is_error ? "Error" : "(done)") });
        }
        if (pendingShots.length) {
          history.push({
            role: "user",
            content: [
              { type: "text", text: "Screenshot of the preview (from view_preview):" },
              ...pendingShots.splice(0).map((url) => ({ type: "image_url" as const, image_url: { url } })),
            ],
            _meta: { screenshot: true },
          });
        }
        emit();
        break;
      }
      case "result":
        gotResult = true;
        if (e.session_id) sessionId = e.session_id;
        if (e.is_error || (e.subtype && e.subtype !== "success")) {
          resultError =
            e.subtype === "error_max_turns"
              ? "Stopped: Claude Code reached its turn limit. Send a message to let it continue."
              : String(e.result || e.subtype || "Claude Code reported an error.");
        }
        break;
    }
  };

  const handleToolCall = async (msg: { callId: number; name: string; args: Record<string, any> }) => {
    const { result, changed, image } = await executeTool(msg.name, msg.args ?? {}, opts.tools);
    const content: unknown[] = [{ type: "text", text: result }];
    const shot = image && /^data:([\w/+.-]+);base64,(.+)$/s.exec(image);
    if (shot) {
      content.push({ type: "image", data: shot[2], mimeType: shot[1] });
      pendingShots.push(image!);
    }
    try {
      helper.send({ type: "tool_result", callId: msg.callId, content, isError: /^(Error|Refused)\b/.test(result) });
    } catch {
      /* disconnected: the run ends */
    }
    if (changed) onFilesChanged();
  };

  try {
    if (!helper.connected) throw new Error("The Claude Code helper is not connected. Open Settings → AI to connect it.");
    await new Promise<void>((resolve, reject) => {
      const off = helper.onMessage((msg) => {
        if (msg.type === "disconnected") {
          off();
          reject(new Error("Lost the connection to the Claude Code helper."));
          return;
        }
        if (msg.runId !== runId) return;
        if (msg.type === "event") onEvent(msg.event);
        else if (msg.type === "tool_call") handleToolCall(msg);
        else if (msg.type === "run_error") {
          off();
          reject(new Error(msg.error));
        } else if (msg.type === "exit") {
          off();
          if (signal.aborted) reject(new DOMException("Aborted", "AbortError"));
          else if (!gotResult && msg.code !== 0)
            reject(new Error(`Claude Code exited (${msg.signal ?? `code ${msg.code}`}). ${String(msg.stderr ?? "").split("\n").slice(-4).join(" ")}`.trim()));
          else resolve();
        }
      });
      signal.addEventListener("abort", () => {
        try {
          helper.send({ type: "cancel", runId });
        } catch {
          off();
          reject(new DOMException("Aborted", "AbortError"));
        }
      });
      helper.send({
        type: "run",
        runId,
        prompt: opts.prompt,
        systemPrompt: opts.system,
        model: opts.model || undefined,
        sessionId: opts.sessionId,
        tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
      });
    });
    if (resultError) noteError(history, resultError, meta);
  } catch (err) {
    const aborted = (err as Error)?.name === "AbortError";
    noteError(history, aborted ? "Stopped by user." : (err as Error)?.message ?? String(err), meta);
  } finally {
    // drop empty assistant shells (a message_start with nothing after it)
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i];
      if (m.role === "assistant" && !m.content && !m.tool_calls?.length && !m._meta?.error) history.splice(i, 1);
    }
    closeOpenToolCalls(history);
    emit();
  }
  return { history, sessionId };
}
