import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChatMessage, ContentPart, ToolCall } from "../lib/agent";
import { subjectOf, type Project } from "../lib/storage";
import { splitNextSteps } from "../lib/nextSteps";
import { setOutsideAllowed, useOutside } from "../lib/remote";

interface Props {
  project: Project | null;
  running: boolean;
  canSend: boolean;
  aiReady: boolean;
  /** e.g. "Claude Code · sonnet" or "Claude Haiku 4.5 · $1.00 / $5.00" */
  aiLabel: string;
  onSend: (text: string) => void;
  onStop: () => void;
  onOpenSettings: () => void;
  onClear: () => void;
  onNew: () => void;
  onDesign: () => void;
}

/** Starting points for the chat, by what the dashboard is about. */
const SUGGESTIONS: Record<"dandiset" | "file" | "object", string[]> = {
  dandiset: [
    "Add a panel with the number of sessions per subject",
    "Make the files table show only NWB files, grouped by subject",
    "On a file's page, show the trials table and a timeline of trial events",
    "Use a lighter, more compact layout for the overview",
  ],
  file: [
    "Summarise the session at the top: duration, trials, units",
    "Show the trials on a timeline with the behavioural events",
    "Add the units table, with each unit's raster around the stimulus",
    "Plot the behavioural signals over the whole session",
  ],
  object: [
    "Explain in plain words what this object holds",
    "Show its contents as a sortable, filterable table",
    "Add distributions of its main values",
    "Plot it over time, with zoom",
  ],
};

export default function Chat(props: Props) {
  const { project, running, canSend, aiReady, aiLabel } = props;
  const outside = useOutside();
  const remoteBusy = outside.busy > 0;
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = project?.messages ?? [];
  const subject = project ? subjectOf(project) : null;
  const scope = !subject || subject.kind === "dandiset" ? "dandiset" : subject.objectPath ? "object" : "file";
  const what = scope === "dandiset" ? "dandiset" : scope === "file" ? "file" : "object";

  const results = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) if (m.role === "tool") map.set(m.tool_call_id, m.content);
    return map;
  }, [messages]);

  // The latest group of calls from a Claude Code session outside the browser (its pending calls show as running).
  let lastOutside = messages.length - 1;
  while (lastOutside >= 0 && !(messages[lastOutside].role === "assistant" && (messages[lastOutside] as { _meta?: { backend?: string } })._meta?.backend === "external")) lastOutside--;

  const totalCost = messages.reduce((sum, m) => sum + (m.role === "assistant" ? m._meta?.cost ?? 0 : 0), 0);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || running || !canSend) return false;
    props.onSend(t);
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });
    return true;
  };
  const submit = () => {
    if (send(input)) setInput("");
  };
  // A next step from a reply is sent as it is; whatever the user is typing stays in the box.
  const pick = (text: string) => void send(text);

  return (
    <section className="chat">
      <header className="chat-header">
        <div className="chat-title" title={project?.name}>
          {project?.name ?? "…"}
        </div>
        <button
          className="icon-btn clear-chat"
          onClick={props.onClear}
          disabled={running || !messages.length}
          title="Clear chat (keeps the app and its files)"
          aria-label="Clear chat"
        >
          Clear
        </button>
        <button className="model-chip" onClick={props.onOpenSettings} title="Change the AI backend or model">
          <span className={"dot " + (aiReady ? "ok" : "warn")} />
          <span className="model-name">{aiLabel}</span>
        </button>
      </header>

      <div className="messages" ref={scrollRef}>
        {!project && (
          <div className="chat-empty">
            <h2>Dashboards for DANDI datasets</h2>
            <p>
              Pick a dandiset and an AI agent designs a first interactive dashboard for it, built from figlets components
              and running live in your browser. Then chat with the agent to change it, and publish it to figpack.
            </p>
            <button className="btn btn-primary" onClick={props.onNew}>
              + New dashboard
            </button>
          </div>
        )}
        {project && messages.length === 0 && (
          <div className="chat-empty">
            <h2>Starter dashboard</h2>
            <p>This dashboard has the generic starter panels. Ask the agent to design one for this {what}, or describe a change.</p>
            {!aiReady ? (
              <button className="btn btn-primary" onClick={props.onOpenSettings}>
                Set up AI to start
              </button>
            ) : (
              <button className="btn btn-primary" onClick={props.onDesign} disabled={!canSend || running}>
                Design a dashboard for this {what}
              </button>
            )}
            <div className="suggestions">
              {SUGGESTIONS[scope].map((s) => (
                <button key={s} className="suggestion" onClick={() => setInput(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <MessageView
            key={i}
            message={m}
            results={results}
            live={(running && i === messages.length - 1) || (remoteBusy && i === lastOutside)}
            onPick={running || !canSend ? undefined : pick}
          />
        ))}
        {running && messages[messages.length - 1]?.role !== "assistant" && <div className="thinking">Working…</div>}
      </div>

      <OutsideBar />
      <footer className="composer">
        <textarea
          value={input}
          placeholder={!project ? "Create a dashboard first" : canSend ? "Describe what to add or change…" : "Starting sandbox…"}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={3}
        />
        <div className="composer-bar">
          <span className="cost" title="Total OpenRouter cost for this dashboard's chat">
            {totalCost > 0 ? `$${totalCost.toFixed(4)} spent` : ""}
          </span>
          {running ? (
            <button className="btn" onClick={props.onStop}>
              Stop
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => submit()} disabled={!input.trim() || !canSend}>
              Send
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}

const ACTIVE_FOR_MS = 60_000; // "working" stays up this long after the last call (sessions think between calls)
const PAUSED_FOR_MS = 10 * 60_000; // "paused" shows this long after a stop or a refused call

/** A Claude Code session outside the browser is working here (or was stopped): say so, with Stop / Resume. */
function OutsideBar() {
  const o = useOutside();
  const [, tick] = useState(0);
  const age = Date.now() - o.lastAt;
  const working = o.allowed && (o.busy > 0 || age < ACTIVE_FOR_MS);
  const paused = !o.allowed && age < PAUSED_FOR_MS;
  // Re-check when the bar should go away.
  useEffect(() => {
    if (!working && !paused) return;
    const t = setTimeout(() => tick((n) => n + 1), o.busy > 0 ? 5000 : Math.max(1000, (o.allowed ? ACTIVE_FOR_MS : PAUSED_FOR_MS) - age + 50));
    return () => clearTimeout(t);
  });
  if (!working && !paused) return null;
  return (
    <div className={"outside-bar" + (paused ? " paused" : "")} role="status">
      <span className={"dot" + (o.busy > 0 ? " live" : "")} />
      <span className="outside-text">
        {paused ? "Outside Claude Code sessions are paused" : o.busy > 0 ? "Claude Code (outside the browser) is working" : "Claude Code (outside the browser) is working here"}
      </span>
      {paused ? (
        <button className="btn btn-small" onClick={() => setOutsideAllowed(true)} title="Let Claude Code sessions outside the browser work in this tab again">
          Resume
        </button>
      ) : (
        <button className="btn btn-small" onClick={() => setOutsideAllowed(false)} title="Refuse its calls until you resume (it is told to stop and ask you)">
          Stop
        </button>
      )}
    </div>
  );
}

interface MessageProps {
  message: ChatMessage;
  results: Map<string, string>;
  live: boolean;
  /** Send a next step as the user's request; missing while the agent is busy. */
  onPick?: (text: string) => void;
}

function MessageView({ message, results, live, onPick }: MessageProps) {
  if (message.role === "tool") return null;
  if (message.role === "user") {
    if (typeof message.content !== "string") return <ScreenshotMessage parts={message.content} />;
    if (message._meta?.auto) return <AutoRequest text={message.content} />;
    return <div className="msg user">{message.content}</div>;
  }
  const { content, tool_calls, _meta } = message;
  // While the reply streams in, its list may be half-written: show it as text until it is done.
  const { body, steps, after } = content && !live ? splitNextSteps(content) : { body: content, steps: [], after: "" };
  const outside = _meta?.backend === "external";
  return (
    <div className={"msg assistant" + (outside ? " outside" : "")}>
      {outside && <div className="msg-source">Claude Code · outside the browser</div>}
      {body && <div className="msg-text">{renderMarkdown(body)}</div>}
      {steps.length > 0 && (
        <div className="next-steps">
          <div className="next-steps-title">Next steps</div>
          {steps.map((step) => (
            <button
              key={step}
              className="suggestion"
              onClick={() => onPick?.(step)}
              disabled={!onPick}
              title={onPick ? "Send this request" : "Wait for the agent to finish"}
            >
              {step}
            </button>
          ))}
        </div>
      )}
      {after && <div className="msg-text">{renderMarkdown(after)}</div>}
      {tool_calls?.map((c) => <ToolRow key={c.id} call={c} result={results.get(c.id)} live={live} />)}
      {live && !content && !tool_calls?.length && <div className="thinking">Thinking…</div>}
      {_meta?.error && <div className="msg-error">{_meta.error}</div>}
    </div>
  );
}

/** The app's own request (e.g. "design a starting dashboard"), collapsed to one line. */
function AutoRequest({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const first = text.split("\n")[0];
  return (
    <div className="msg user auto" onClick={() => setOpen(!open)} title={open ? "Click to collapse" : "Click to see the full request"}>
      {open ? text : first}
    </div>
  );
}

const TOOL_LABELS: Record<string, string> = {
  list_files: "Listed files",
  read_file: "Read",
  write_file: "Wrote",
  edit_file: "Edited",
  delete_file: "Deleted",
  run_command: "Ran",
  get_dev_server_logs: "Checked dev server logs",
  view_preview: "Looked at the preview",
  interact_preview: "Used the preview:",
  dandi_dandiset_info: "Read the dandiset's metadata",
  dandi_list_assets: "Listed files",
  dandi_asset_info: "Read file metadata",
  nwb_tree: "Read NWB structure",
  nwb_read: "Read NWB data",
  zarr_info: "Read OME-Zarr image",
  nifti_header: "Read NIfTI header",
  dandi_read_text: "Read",
  explore: "Explored the data",
  bake_data: "Baked",
  measure_performance: "Measured page speed",
  publish: "Published to figpack",
};

/** A screenshot the agent took of the preview (added automatically after view_preview). */
function ScreenshotMessage({ parts }: { parts: ContentPart[] }) {
  const [big, setBig] = useState(false);
  const images = parts.filter((p): p is Extract<ContentPart, { type: "image_url" }> => p.type === "image_url");
  if (!images.length) return null;
  return (
    <div className="msg screenshot">
      <div className="screenshot-label">Preview screenshot</div>
      {images.map((p, i) => (
        <img
          key={i}
          src={p.image_url.url}
          alt="Screenshot of the preview the agent looked at"
          className={big ? "big" : ""}
          onClick={() => setBig(!big)}
          title={big ? "Click to shrink" : "Click to enlarge"}
        />
      ))}
    </div>
  );
}

/** The call itself, for the expanded row: the command, the file and what changed, or the arguments. */
function callText(name: string, args: Record<string, unknown>): string {
  const clip = (v: unknown, n = 1500) => {
    const t = typeof v === "string" ? v : JSON.stringify(v);
    return t.length > n ? `${t.slice(0, n)}… (${t.length.toLocaleString()} characters)` : t;
  };
  switch (name) {
    case "run_command":
      return `$ ${args.command ?? ""}`;
    case "write_file":
      return `${args.path}\n(${String(args.content ?? "").length.toLocaleString()} characters, ${String(args.content ?? "").split("\n").length} lines)`;
    case "edit_file":
      return `${args.path}\n\nreplace:\n${clip(args.old_string)}\n\nwith:\n${clip(args.new_string)}`;
    default: {
      const entries = Object.entries(args);
      if (!entries.length) return "";
      if (entries.length === 1 && typeof entries[0][1] !== "object") return `${entries[0][0]}: ${clip(entries[0][1])}`;
      return JSON.stringify(Object.fromEntries(entries.map(([k, v]) => [k, typeof v === "string" ? clip(v, 500) : v])), null, 2);
    }
  }
}

function ToolRow({ call, result, live }: { call: ToolCall; result?: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  let detail = "";
  let args: Record<string, unknown> | null = null;
  try {
    const a = JSON.parse(call.function.arguments || "{}");
    args = a;
    detail =
      (call.function.name === "nwb_read" ? `${a.path ?? ""}` : undefined) ??
      a.path ??
      a.command ??
      a.glob ??
      (call.function.name === "bake_data" ? `data/${a.name}.json` : undefined) ??
      (call.function.name === "measure_performance" ? `${a.route ?? "#/"}${a.build ? " (build)" : ""}` : undefined) ??
      (["zarr_info", "nifti_header", "dandi_read_text"].includes(call.function.name) ? String(a.asset ?? "").split("/").pop() : undefined) ??
      (call.function.name === "nwb_tree" ? `${String(a.asset ?? "").slice(0, 8)}… ${a.root ?? ""}` : undefined) ??
      (call.function.name === "interact_preview" ? [a.action, a.ref ?? a.selector, a.text].filter(Boolean).join(" ") : "");
  } catch {
    /* still streaming */
  }
  const full = args ? callText(call.function.name, args) : "";
  // The tooltip: the whole detail (it is cut off with … in the row), or the call when there is no detail.
  const tip = (full.length > 600 ? full.slice(0, 600) + "…" : full) || detail || undefined;
  const failed = result != null && /^(Error|Refused)|exit code: (?!0\b)/.test(result);
  const state = result == null ? (live ? "pending" : "cancelled") : failed ? "failed" : "done";
  const canOpen = result != null || !!full;
  return (
    <div className={`tool ${state}`}>
      <button className="tool-head" onClick={() => setOpen(!open)} disabled={!canOpen} title={tip} aria-expanded={open}>
        <span className="tool-icon">{state === "pending" ? "◌" : state === "failed" ? "!" : "✓"}</span>
        <span className="tool-label">{TOOL_LABELS[call.function.name] ?? call.function.name}</span>
        {detail && <code className="tool-detail">{detail}</code>}
      </button>
      {open && (
        <div className="tool-body">
          {full && (
            <>
              <div className="tool-section">Call</div>
              <pre className="tool-call">{full}</pre>
            </>
          )}
          <div className="tool-section">Output</div>
          <pre className="tool-result">{result ?? (state === "pending" ? "Running…" : "No output (cancelled).")}</pre>
        </div>
      )}
    </div>
  );
}

/** Tiny markdown renderer: code fences, inline code, bold, bullet lists. */
function renderMarkdown(text: string): ReactNode {
  const parts = text.split(/```[\w-]*\n?/);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <pre key={i} className="md-code">
        {part.replace(/\n$/, "")}
      </pre>
    ) : (
      <Fragment key={i}>
        {part
          .split(/\n{2,}/)
          .filter((p) => p.trim())
          .map((para, j) => {
            const lines = para.split("\n");
            if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
              return (
                <ul key={j}>
                  {lines.map((l, k) => (
                    <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</li>
                  ))}
                </ul>
              );
            }
            return <p key={j}>{inline(para)}</p>;
          })}
      </Fragment>
    ),
  );
}

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((t, i) => {
    if (t.startsWith("`") && t.endsWith("`") && t.length > 1) return <code key={i}>{t.slice(1, -1)}</code>;
    if (t.startsWith("**") && t.endsWith("**") && t.length > 3) return <strong key={i}>{t.slice(2, -2)}</strong>;
    return t;
  });
}
