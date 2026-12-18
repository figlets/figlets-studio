import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Backend, Settings } from "../lib/storage";
import { formatPrice, startOAuth, suggestedModels, type ModelInfo } from "../lib/openrouter";
import { helper, HELPER_COMMAND, HELPER_COMMAND_FROM_CLONE } from "../lib/helper";
import { setOutsideAllowed, useOutside } from "../lib/remote";

export type SettingsFocus = false | "ai" | "figpack";

interface Props {
  settings: Settings;
  focus: SettingsFocus;
  models: ModelInfo[] | null;
  modelsError: string | null;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}

const CLAUDE_MODELS: { id: string; label: string }[] = [
  { id: "", label: "Default" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "haiku", label: "Haiku" },
  { id: "fable", label: "Fable" },
];

const mask = (key: string) => `··· ${key.slice(-4)}`;

export default function SettingsModal({ settings, focus, models, modelsError, onChange, onClose }: Props) {
  const [tab, setTab] = useState<"ai" | "publishing">(focus === "figpack" ? "publishing" : "ai");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="modal-header">
          <h2 id="settings-title">Settings</h2>
          <div className="settings-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "ai"} className={tab === "ai" ? "active" : ""} onClick={() => setTab("ai")}>
              AI
            </button>
            <button role="tab" aria-selected={tab === "publishing"} className={tab === "publishing" ? "active" : ""} onClick={() => setTab("publishing")}>
              Publishing
            </button>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        {tab === "ai" ? (
          <AiTab settings={settings} models={models} modelsError={modelsError} onChange={onChange} />
        ) : (
          <PublishingTab settings={settings} onChange={onChange} />
        )}
      </div>
    </div>
  );
}

// ---- AI ----

const BACKENDS: { id: Backend; title: string; sub: string }[] = [
  { id: "openrouter", title: "OpenRouter", sub: "Your API key, pay per use" },
  { id: "claude-code", title: "Claude Code", sub: "Your Claude subscription, via this computer" },
];

function AiTab({ settings, models, modelsError, onChange }: { settings: Settings; models: ModelInfo[] | null; modelsError: string | null; onChange: (p: Partial<Settings>) => void }) {
  return (
    <div className="settings-body">
      <div className="backend-cards" role="radiogroup" aria-label="AI backend">
        {BACKENDS.map((b) => (
          <button
            key={b.id}
            role="radio"
            aria-checked={settings.backend === b.id}
            aria-label={`${b.title}: ${b.sub}`}
            className={"backend-card" + (settings.backend === b.id ? " active" : "")}
            onClick={() => onChange({ backend: b.id })}
          >
            <span className="backend-title">{b.title}</span>
            <span className="backend-sub">{b.sub}</span>
          </button>
        ))}
      </div>
      {settings.backend === "openrouter" ? (
        <OpenRouterSettings settings={settings} models={models} modelsError={modelsError} onChange={onChange} />
      ) : (
        <ClaudeCodeSettings settings={settings} onChange={onChange} />
      )}
    </div>
  );
}

/** A secret saved in this browser: one line when set, an input when not (or when changing it). */
function KeyField({ label, value, placeholder, onSave, extra }: { label: string; value: string; placeholder: string; onSave: (v: string) => void; extra?: ReactNode }) {
  const [editing, setEditing] = useState(!value);
  const [draft, setDraft] = useState("");
  useEffect(() => setEditing(!value), [value]);
  const save = () => {
    if (!draft.trim()) return;
    onSave(draft.trim());
    setDraft("");
  };
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      {editing ? (
        <div className="key-row">
          <input
            type="password"
            placeholder={placeholder}
            value={draft}
            autoFocus={!!value}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn btn-primary" onClick={save} disabled={!draft.trim()}>
            Save
          </button>
          {value && (
            <button className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
        </div>
      ) : (
        <div className="field-value">
          <span className="ok-mark">✓</span> Saved <code>{mask(value)}</code>
          <button className="link-btn" onClick={() => setEditing(true)}>
            Change
          </button>
          <button className="link-btn danger" onClick={() => onSave("")}>
            Remove
          </button>
        </div>
      )}
      {extra}
    </div>
  );
}

function OpenRouterSettings({ settings, models, modelsError, onChange }: { settings: Settings; models: ModelInfo[] | null; modelsError: string | null; onChange: (p: Partial<Settings>) => void }) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const suggested = useMemo(() => (models ? suggestedModels(models) : []), [models]);
  const current = models?.find((m) => m.id === settings.model);
  const list = useMemo(() => {
    if (!models) return [];
    const q = query.trim().toLowerCase();
    const base = q || all ? models : suggested;
    const hits = q ? base.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) : base;
    return [...hits].sort((a, b) => a.promptPrice + a.completionPrice - (b.promptPrice + b.completionPrice));
  }, [models, suggested, query, all]);

  return (
    <>
      <KeyField
        label="API key"
        value={settings.apiKey}
        placeholder="sk-or-v1-…"
        onSave={(apiKey) => onChange({ apiKey })}
        extra={
          !settings.apiKey && (
            <div className="field-links">
              <button className="link-btn" onClick={() => startOAuth()}>
                Connect with OpenRouter instead
              </button>
              <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer">
                Get a key ↗
              </a>
            </div>
          )
        }
      />
      <div className="field">
        <div className="field-label">Model</div>
        {!picking ? (
          <div className="field-value">
            <span className="model-current">{current?.name ?? (settings.model || "None chosen")}</span>
            {current && (
              <span className="muted">
                {formatPrice(current.promptPrice)} / {formatPrice(current.completionPrice)} per 1M tokens
              </span>
            )}
            <button className="link-btn" onClick={() => setPicking(true)}>
              Change
            </button>
          </div>
        ) : (
          <div className="model-picker">
            <div className="key-row">
              <input type="search" autoFocus placeholder={`Search ${models?.length ?? ""} models…`} value={query} onChange={(e) => setQuery(e.target.value)} />
              <button className="btn" onClick={() => setPicking(false)}>
                Done
              </button>
            </div>
            <div className="model-list" role="listbox" aria-label="Models">
              {modelsError && <div className="banner error">{modelsError}</div>}
              {!models && !modelsError && <div className="muted">Loading models…</div>}
              {list.map((m) => (
                <button
                  key={m.id}
                  role="option"
                  aria-selected={m.id === settings.model}
                  className={"model-row" + (m.id === settings.model ? " selected" : "")}
                  onClick={() => {
                    onChange({ model: m.id });
                    setPicking(false);
                  }}
                  title={m.id}
                >
                  <span className="model-row-name">
                    {m.name}
                    {!m.vision && <span className="muted"> · no screenshots</span>}
                  </span>
                  <span className="model-row-price">
                    {formatPrice(m.promptPrice)} / {formatPrice(m.completionPrice)}
                  </span>
                </button>
              ))}
              {models && !list.length && <div className="muted">No models match.</div>}
            </div>
            {!query && (
              <button className="link-btn" onClick={() => setAll(!all)}>
                {all ? "Show suggested only" : `Show all ${models?.length ?? ""} models`}
              </button>
            )}
          </div>
        )}
      </div>
      <details className="how">
        <summary>How this works</summary>
        <p>
          The agent runs in this page and calls OpenRouter with your key; usage is billed to your OpenRouter account.
          The key is stored only in this browser and sent only to openrouter.ai. Prices are USD per million input /
          output tokens. Models marked "no screenshots" can't see the preview, only its text outline.
        </p>
      </details>
    </>
  );
}

function ClaudeCodeSettings({ settings, onChange }: { settings: Settings; onChange: (p: Partial<Settings>) => void }) {
  const link = useSyncExternalStore(helper.subscribe, helper.getState);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [tried, setTried] = useState(false); // show connection errors only for a try made here, not a stale one
  const connect = () => {
    if (!code.trim()) return;
    setTried(true);
    helper.connect(code);
  };
  const connected = link.status === "connected";
  const ok = connected && !!link.claudeVersion && !link.mismatch;
  const outside = useOutside();

  return (
    <>
      {connected || link.status === "connecting" ? (
        <div className="field">
          <div className="field-label">Helper</div>
          <div className="field-value">
            <span className={ok ? "ok-mark" : "warn-mark"}>{ok ? "✓" : link.status === "connecting" ? "…" : "!"}</span>
            <span>{link.status === "connecting" ? "Connecting…" : ok ? `Connected · ${link.claudeVersion}` : link.message}</span>
            <button className="link-btn" onClick={() => helper.disconnect()}>
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <ol className="steps">
          <li>
            <div className="field-label">Run the helper in a terminal</div>
            <div className="cmd-box">
              <code>{HELPER_COMMAND}</code>
              <button
                className="btn btn-small"
                onClick={() => {
                  navigator.clipboard?.writeText(HELPER_COMMAND);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </li>
          <li>
            <div className="field-label">Open the link it prints, or paste its pairing code</div>
            <div className="key-row">
              <input
                placeholder="e.g. 51755kfxprqmtwhy"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && connect()}
                autoComplete="off"
                spellCheck={false}
              />
              <button className="btn btn-primary" onClick={connect} disabled={!code.trim()}>
                Connect
              </button>
            </div>
            {tried && link.status === "error" && <div className="field-error">{link.message}</div>}
          </li>
        </ol>
      )}
      {connected && (
        <div className="field">
          <div className="field-label">Your own Claude Code sessions (optional)</div>
          {!link.extUrl ? (
            <div className="field-hint">This helper is too old for it: stop it and start it again with the latest command.</div>
          ) : (
            <>
              <label className="check-row">
                <input type="checkbox" checked={outside.allowed} onChange={(e) => setOutsideAllowed(e.target.checked)} />
                <span>Let them work on dashboards in this tab</span>
              </label>
              <div className="field-hint">
                Install the figlets-studio plugin once, in a terminal. Then any <code>claude</code> session can work on the
                dashboard open here (or open and create dashboards): ask it, e.g. "use figlets-studio to add a raster
                panel". Its changes show up here live and in the chat, where a Stop button pauses it.
              </div>
              <CmdBox command="claude plugin marketplace add figlets/figlets-studio" />
              <CmdBox command="claude plugin install figlets-studio@figlets-studio" />
              {helperOlderThan(link.version, 0, 4) && (
                <div className="field-hint">The plugin needs helper 0.4.0 or later: stop this one and start it again with the command.</div>
              )}
              <details className="how">
                <summary>Without the plugin</summary>
                <p>Add the helper's endpoint yourself (it only works while the helper is on this port):</p>
                <CmdBox command={`claude mcp add --scope user --transport http figlets-studio ${link.extUrl}`} />
              </details>
            </>
          )}
        </div>
      )}
      <div className="field">
        <div className="field-label">Model</div>
        <div className="segmented model-segmented">
          {CLAUDE_MODELS.map((m) => (
            <button key={m.id} className={settings.claudeModel === m.id ? "active" : ""} onClick={() => onChange({ claudeModel: m.id })}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <details className="how">
        <summary>How this works</summary>
        <p>
          The helper runs the Claude Code installed on this computer (needs Node 18+, and Claude Code logged in: run{" "}
          <code>claude</code> once). This page starts each turn; Claude's only tools are this page's (the in-browser
          sandbox and DANDI), so it can't read or change anything on your computer. The connection goes only to
          127.0.0.1. "Default" uses your Claude Code model setting.
        </p>
        <p>
          For your own use with your own subscription: don't run the helper so that other people can use it. If
          ANTHROPIC_API_KEY is set where the helper runs, it's ignored (start it with <code>--use-api-key</code> to use it).
        </p>
        <p>
          Chrome and Firefox ask once to let this site reach your computer: allow it. Safari blocks it from the https
          site: run the builder locally instead. From a clone of the repository: <code>{HELPER_COMMAND_FROM_CLONE}</code>.
        </p>
      </details>
    </>
  );
}

/** True if helper version `v` ("0.3.0") is older than major.minor. */
function helperOlderThan(v: string, major: number, minor: number): boolean {
  const [a, b] = v.split(".").map(Number);
  return !(a > major || (a === major && b >= minor));
}

function CmdBox({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="cmd-box">
      <code>{command}</code>
      <button
        className="btn btn-small"
        onClick={() => {
          navigator.clipboard?.writeText(command);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

// ---- publishing ----

function PublishingTab({ settings, onChange }: { settings: Settings; onChange: (p: Partial<Settings>) => void }) {
  return (
    <div className="settings-body">
      <KeyField
        label="figpack API key"
        value={settings.figpackApiKey}
        placeholder="figpack API key"
        onSave={(figpackApiKey) => onChange({ figpackApiKey })}
        extra={
          <div className="field-links">
            <a href="https://manage.figpack.org" target="_blank" rel="noreferrer">
              figpack-manage ↗
            </a>
          </div>
        }
      />
      <details className="how">
        <summary>How this works</summary>
        <p>
          "Publish to figpack" builds the dashboard and uploads it as a new figure on figures.figpack.org, with a new
          URL each time. Figures expire after 24 hours unless you pin or renew them in figpack-manage. The key is
          stored only in this browser and sent only to figpack-api.figpack.org.
        </p>
      </details>
    </div>
  );
}
