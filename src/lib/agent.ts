// Chat history (shared by both backends) and the OpenRouter backend: a streaming tool-use loop
// against OpenRouter's OpenAI-compatible chat completions API, with the tools from tools.ts.
import { executeTool, parseArgs, TOOLS, type ToolContext } from "./tools";

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface AssistantMeta {
  model?: string;
  backend?: "openrouter" | "claude-code" | "external"; // external: a Claude Code session outside the browser (remote.ts)
  cost?: number;
  error?: string;
  msgId?: string; // Claude Code: the API message id this turn came from
}

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export type ChatMessage =
  // `screenshot`: added automatically after view_preview, to show the model the preview image.
  // `auto`: written by the app (e.g. the first "design a dashboard" request), shown collapsed.
  | { role: "user"; content: string | ContentPart[]; _meta?: { screenshot?: true; auto?: true } }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; _meta?: AssistantMeta }
  | { role: "tool"; tool_call_id: string; content: string };

const MAX_STEPS = 60;

/** Tools that only read, so several can run at once. */
const READ_ONLY = new Set([
  "list_files", "read_file", "get_dev_server_logs", "explore", "dandi_dandiset_info", "dandi_list_assets",
  "dandi_asset_info", "nwb_tree", "nwb_read", "zarr_info", "nifti_header", "dandi_read_text",
]);

/** Convert stored history into what the API accepts (drop UI-only fields and empty turns). */
function toApiMessages(history: ChatMessage[], system: string) {
  const out: unknown[] = [{ role: "system", content: system }];
  // Only the newest screenshot is sent as an image; older ones become a short placeholder.
  let lastShot = -1;
  history.forEach((m, i) => {
    if (m.role === "user" && m._meta?.screenshot) lastShot = i;
  });
  for (const [i, m] of history.entries()) {
    if (m.role === "assistant") {
      const hasTools = !!m.tool_calls?.length;
      if (!m.content && !hasTools) continue;
      out.push({ role: "assistant", content: m.content || null, ...(hasTools ? { tool_calls: m.tool_calls } : {}) });
    } else if (m.role === "user") {
      if (m._meta?.screenshot && i !== lastShot) out.push({ role: "user", content: "[An earlier preview screenshot, omitted to save tokens.]" });
      else out.push({ role: "user", content: m.content });
    } else {
      out.push(m);
    }
  }
  return out;
}

interface StreamDelta {
  content?: string | null;
  tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
}

/** Stream one completion, mutating `msg` as tokens arrive. */
async function streamCompletion(opts: {
  apiKey: string;
  model: string;
  system: string;
  history: ChatMessage[];
  msg: Extract<ChatMessage, { role: "assistant" }>;
  signal: AbortSignal;
  onDelta: () => void;
}) {
  const { apiKey, model, system, history, msg, signal, onDelta } = opts;
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": window.location.origin,
      "X-Title": "Figlets Studio",
    },
    body: JSON.stringify({
      model,
      messages: toApiMessages(history, system),
      tools: TOOLS.map((t) => ({ type: "function", function: t })),
      stream: true,
      usage: { include: true },
    }),
  });
  if (!res.ok || !res.body) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      detail = j?.error?.message ?? detail;
    } catch {
      /* not JSON */
    }
    throw new Error(`OpenRouter error: ${detail}`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  const calls: ToolCall[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue; // keep-alive comments
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk: { choices?: { delta?: StreamDelta }[]; usage?: { cost?: number }; error?: { message?: string } };
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) throw new Error(`OpenRouter error: ${chunk.error.message ?? "unknown"}`);
      if (chunk.usage?.cost != null) msg._meta = { ...msg._meta, cost: (msg._meta?.cost ?? 0) + chunk.usage.cost };
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) msg.content = (msg.content ?? "") + delta.content;
      for (const tc of delta.tool_calls ?? []) {
        const call = (calls[tc.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.function.name += tc.function.name;
        if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
      }
      if (calls.length) msg.tool_calls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
      onDelta();
    }
  }
}

export interface RunAgentOptions {
  history: ChatMessage[]; // must end with the new user message
  system: string;
  tools: ToolContext;
  signal: AbortSignal;
  onUpdate: (messages: ChatMessage[]) => void;
  onFilesChanged: () => void;
}

/** Make every tool call have a result (the API rejects the next request otherwise). */
export function closeOpenToolCalls(history: ChatMessage[]) {
  const answered = new Set(history.filter((m) => m.role === "tool").map((m) => (m as { tool_call_id: string }).tool_call_id));
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (m.role !== "assistant" || !m.tool_calls) continue;
    const missing = m.tool_calls.filter((c) => !answered.has(c.id));
    if (!missing.length) continue;
    let j = i + 1;
    while (j < history.length && history[j].role === "tool") j++;
    history.splice(j, 0, ...missing.map((c) => ({ role: "tool" as const, tool_call_id: c.id, content: "Cancelled." })));
    missing.forEach((c) => answered.add(c.id));
  }
}

/** Record an error or a stop on the last assistant turn (or a new one). */
export function noteError(history: ChatMessage[], note: string, meta: AssistantMeta) {
  const last = history[history.length - 1];
  if (last?.role === "assistant" && !last.tool_calls?.length) last._meta = { ...last._meta, error: note };
  else history.push({ role: "assistant", content: null, _meta: { ...meta, error: note } });
}

/** OpenRouter: run the agent until it stops calling tools. Returns the full updated history. */
export async function runOpenRouter(opts: RunAgentOptions & { apiKey: string; model: string }): Promise<ChatMessage[]> {
  const { apiKey, model, signal, onUpdate, onFilesChanged } = opts;
  const history = [...opts.history];
  const emit = () => onUpdate(history.map((m) => ({ ...m })));
  const meta: AssistantMeta = { model, backend: "openrouter" };

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const msg: Extract<ChatMessage, { role: "assistant" }> = { role: "assistant", content: "", _meta: { ...meta } };
      history.push(msg);
      await streamCompletion({ apiKey, model, system: opts.system, history: history.slice(0, -1), msg, signal, onDelta: emit });
      emit();
      if (!msg.tool_calls?.length) return history;

      const images: string[] = [];
      const exec = async (call: ToolCall) => {
        const args = parseArgs(call.function.arguments);
        return typeof args === "string" ? { result: args, changed: false, image: undefined } : executeTool(call.function.name, args, opts.tools);
      };
      // Runs of read-only calls (exploring data, reading files) go out together; anything else in order.
      const calls = msg.tool_calls;
      for (let i = 0; i < calls.length; ) {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        let j = i + 1;
        if (READ_ONLY.has(calls[i].function.name)) while (j < calls.length && READ_ONLY.has(calls[j].function.name)) j++;
        const results = await Promise.all(calls.slice(i, j).map(exec));
        results.forEach(({ result, changed, image }, k) => {
          history.push({ role: "tool", tool_call_id: calls[i + k].id, content: result });
          if (image) images.push(image);
          if (changed) onFilesChanged();
        });
        emit();
        i = j;
      }
      // Tool results are text-only for many providers, so screenshots follow as a user message.
      if (images.length) {
        history.push({
          role: "user",
          content: [
            { type: "text", text: "Screenshot of the preview (from view_preview):" },
            ...images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
          ],
          _meta: { screenshot: true },
        });
        emit();
      }
    }
    history.push({ role: "assistant", content: `Stopped after ${MAX_STEPS} steps. Send a message to let me continue.`, _meta: meta });
    return history;
  } catch (err) {
    const aborted = (err as Error)?.name === "AbortError";
    noteError(history, aborted ? "Stopped by user." : (err as Error)?.message ?? String(err), meta);
    return history;
  } finally {
    closeOpenToolCalls(history);
    emit();
  }
}

/** Plain-text transcript of turns, for bringing a new Claude Code session up to date. */
export function transcript(messages: ChatMessage[], maxChars = 12_000): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === "user" && typeof m.content === "string") lines.push(`USER: ${m.content}`);
    else if (m.role === "assistant") {
      if (m.content) lines.push(`ASSISTANT: ${m.content}`);
      for (const c of m.tool_calls ?? []) {
        const a = parseArgs(c.function.arguments);
        const detail = typeof a === "string" ? "" : a.path ?? a.command ?? a.asset ?? "";
        lines.push(`  [${c.function.name}${detail ? ` ${detail}` : ""}]`);
      }
    }
  }
  const text = lines.join("\n");
  return text.length > maxChars ? "…\n" + text.slice(-maxChars) : text;
}
