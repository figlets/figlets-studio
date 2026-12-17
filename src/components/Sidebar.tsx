import { useState, useSyncExternalStore } from "react";
import { subjectOf, type ProjectSummary, type Settings } from "../lib/storage";
import { subjectLabel } from "../lib/subject";
import { helper } from "../lib/helper";

interface Props {
  projects: ProjectSummary[];
  currentId: string | null;
  disabled: boolean;
  settings: Settings;
  onNew: () => void;
  onImport: (url: string) => Promise<void>;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onSettings: () => void;
  onHome: () => void;
}

export default function Sidebar(props: Props) {
  const { projects, currentId, disabled, settings } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [importing, setImporting] = useState<null | { url: string; busy: boolean; error: string | null }>(null);
  const link = useSyncExternalStore(helper.subscribe, helper.getState);

  const runImport = async () => {
    if (!importing?.url.trim()) return;
    setImporting({ ...importing, busy: true, error: null });
    try {
      await props.onImport(importing.url.trim());
      setImporting(null);
    } catch (err) {
      setImporting({ ...importing, busy: false, error: (err as Error)?.message ?? String(err) });
    }
  };

  const commit = () => {
    if (editing) props.onRename(editing, draft);
    setEditing(null);
  };

  // What the AI status chip says
  const claude = settings.backend === "claude-code";
  const aiOk = claude ? link.status === "connected" && !!link.claudeVersion && !link.mismatch : !!settings.apiKey;
  const aiLabel = claude
    ? link.status === "connected"
      ? aiOk
        ? "Claude Code"
        : "Claude Code: check the helper"
      : link.status === "connecting"
        ? "Claude Code: connecting…"
        : "Claude Code: not connected"
    : settings.apiKey
      ? "OpenRouter"
      : "Add an OpenRouter key";

  return (
    <aside className="sidebar">
      <button className={"brand" + (currentId ? "" : " active")} onClick={props.onHome} title="Home: examples and how to start">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={22} height={22} />
        <span>Figlets Studio</span>
      </button>
      <button className="btn btn-primary new-project" onClick={props.onNew} disabled={disabled}>
        + New dashboard
      </button>
      {importing ? (
        <div className="import-box">
          <input
            autoFocus
            placeholder="figpack figure URL"
            value={importing.url}
            disabled={importing.busy}
            onChange={(e) => setImporting({ ...importing, url: e.target.value, error: null })}
            onKeyDown={(e) => {
              if (e.key === "Enter") runImport();
              if (e.key === "Escape") setImporting(null);
            }}
          />
          {importing.error && <div className="import-error">{importing.error}</div>}
          <div className="import-actions">
            <button className="link-btn" onClick={() => setImporting(null)} disabled={importing.busy}>
              Cancel
            </button>
            <button className="btn btn-small btn-primary" onClick={runImport} disabled={importing.busy || !importing.url.trim()}>
              {importing.busy ? "Importing…" : "Import"}
            </button>
          </div>
        </div>
      ) : (
        <button
          className="link-btn import-link"
          onClick={() => setImporting({ url: "", busy: false, error: null })}
          disabled={disabled}
          title="Open the source of a dashboard published to figpack"
        >
          Import from figpack
        </button>
      )}
      <nav className="project-list" aria-label="Dashboards">
        {projects.length === 0 && <div className="sidebar-empty">No dashboards yet.</div>}
        {projects.map((p) => (
          <div
            key={p.id}
            className={"project-item" + (p.id === currentId ? " active" : "") + (disabled ? " disabled" : "")}
            onClick={() => editing !== p.id && props.onSelect(p.id)}
            onDoubleClick={() => {
              setEditing(p.id);
              setDraft(p.name);
            }}
            title="Double-click to rename"
          >
            {editing === p.id ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commit();
                  if (e.key === "Escape") setEditing(null);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <>
                <span className="project-text">
                  <span className="project-name">{p.name}</span>
                  {p.dandisetId && <span className="project-sub">{subjectLabel(subjectOf({ ...p, dandisetVersion: "" }))}</span>}
                </span>
                <button
                  className="icon-btn delete"
                  aria-label={`Delete ${p.name}`}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm(`Delete "${p.name}"? Its files and chat history will be removed from this browser.`)) props.onDelete(p.id);
                  }}
                >
                  ×
                </button>
              </>
            )}
          </div>
        ))}
      </nav>
      <button className="settings-btn" onClick={props.onSettings} title={claude ? link.message : "AI and publishing settings"}>
        <span className={"dot " + (aiOk ? "ok" : "warn")} />
        <span className="settings-btn-text">
          {aiLabel}
          <small>Settings</small>
        </span>
      </button>
    </aside>
  );
}
