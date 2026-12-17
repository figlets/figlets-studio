import { useEffect, useMemo, useRef, useState } from "react";
import {
  fmtBytes,
  getDandiset,
  listNwbFiles,
  nwbChildrenOf,
  parseDandisetId,
  preferredVersion,
  searchDandisets,
  type Asset,
  type DandisetEntry,
  type NwbChild,
} from "../lib/dandi";
import { sessionLabel, type Subject } from "../lib/subject";

type Scope = "dandiset" | "file" | "object";
const SCOPES: { id: Scope; title: string; sub: string }[] = [
  { id: "dandiset", title: "The whole dandiset", sub: "Overview of everything, with a page per file" },
  { id: "file", title: "One file", sub: "One NWB file, usually a recording session" },
  { id: "object", title: "Something in a file", sub: "One table, time series or other object in an NWB file" },
];

interface Props {
  aiReady: boolean;
  aiLabel: string;
  onCreate: (d: { subject: Subject; instructions: string }) => Promise<void>;
  onOpenSettings: () => void;
  onClose: () => void;
}

/**
 * Pick a dandiset (search the archive or paste an id / URL), then what the dashboard is about: the whole
 * dandiset, one NWB file, or one object inside a file; add optional guidance; create.
 */
export default function NewDashboardModal({ aiReady, aiLabel, onCreate, onOpenSettings, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DandisetEntry[] | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<DandisetEntry | null>(null);
  const [instructions, setInstructions] = useState("");
  const [scope, setScope] = useState<Scope>("dandiset");
  const [file, setFile] = useState<Asset | null>(null);
  const [objectPath, setObjectPath] = useState("");
  const [creating, setCreating] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !creating && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, creating]);

  // Search as you type (or look up a pasted id / URL directly).
  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setError(null);
      try {
        const id = parseDandisetId(query);
        if (id && /\d{6}/.test(query.trim().slice(0, 40))) {
          const d = await getDandiset(id, ctrl.signal);
          setResults([d]);
          setCount(1);
        } else {
          const r = await searchDandisets(query, ctrl.signal);
          setResults(r.results);
          setCount(r.count);
        }
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") setError((e as Error)?.message ?? String(e));
      }
    }, query ? 300 : 0);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const ready = !!picked && (scope === "dandiset" || (!!file && (scope === "file" || !!objectPath.trim())));
  const create = async () => {
    if (!picked || !ready) return;
    setCreating(true);
    setError(null);
    try {
      const v = preferredVersion(picked);
      const subject: Subject =
        scope === "dandiset"
          ? { kind: "dandiset", dandisetId: picked.identifier, version: v.version, name: v.name }
          : {
              kind: "nwb-file",
              dandisetId: picked.identifier,
              version: v.version,
              dandisetName: v.name,
              assetId: file!.asset_id,
              path: file!.path,
              objectPath: scope === "object" ? "/" + objectPath.trim().replace(/^\/+|\/+$/g, "") : "",
            };
      await onCreate({ subject, instructions });
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
      setCreating(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !creating && onClose()}>
      <div className="modal new-modal" role="dialog" aria-modal="true" aria-labelledby="new-title">
        <header className="modal-header">
          <h2 id="new-title">New dashboard</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose} disabled={creating}>
            ×
          </button>
        </header>

        {!picked ? (
          <section className="settings-section">
            <p className="hint">Choose a dandiset from the DANDI Archive. Search by title, keyword, species or technique, or paste a dandiset id or URL.</p>
            <input
              ref={inputRef}
              className="search-input"
              autoFocus
              type="search"
              placeholder="e.g. hippocampus, Neuropixels, 000232"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {error && <div className="banner error">{error}</div>}
            <div className="dandiset-list" role="listbox" aria-label="Dandisets">
              {!results && !error && <div className="hint">Loading…</div>}
              {results?.length === 0 && <div className="hint">No dandisets match.</div>}
              {results?.map((d) => {
                const v = preferredVersion(d);
                return (
                  <button key={d.identifier} role="option" aria-selected={false} className="dandiset-row" onClick={() => setPicked(d)}>
                    <span className="dandiset-row-main">
                      <span className="dandiset-row-name">{v.name || "(untitled)"}</span>
                      <span className="dandiset-row-meta">
                        <code>DANDI:{d.identifier}</code>
                        <span>{v.version === "draft" ? "draft" : `v${v.version}`}</span>
                        <span>{v.asset_count.toLocaleString()} files</span>
                        <span>{fmtBytes(v.size)}</span>
                        {d.contact_person && <span>{d.contact_person}</span>}
                      </span>
                    </span>
                    <span className="dandiset-row-go">›</span>
                  </button>
                );
              })}
              {results && count > results.length && (
                <div className="hint">
                  Showing {results.length} of {count.toLocaleString()}. Refine the search to see others.
                </div>
              )}
            </div>
          </section>
        ) : (
          <section className="settings-section">
            <div className="picked">
              <div>
                <div className="dandiset-row-name">{preferredVersion(picked).name}</div>
                <div className="dandiset-row-meta">
                  <code>DANDI:{picked.identifier}</code>
                  <span>{preferredVersion(picked).version === "draft" ? "draft (no published version yet)" : `version ${preferredVersion(picked).version}`}</span>
                  <span>{preferredVersion(picked).asset_count.toLocaleString()} files</span>
                  <span>{fmtBytes(preferredVersion(picked).size)}</span>
                  <a href={`https://dandiarchive.org/dandiset/${picked.identifier}`} target="_blank" rel="noreferrer">
                    DANDI Archive ↗
                  </a>
                </div>
              </div>
              <button
                className="link-btn"
                onClick={() => {
                  setPicked(null);
                  setFile(null);
                  setObjectPath("");
                }}
                disabled={creating}
              >
                Change
              </button>
            </div>
            <div className="field-label">What is the dashboard about?</div>
            <div className="scope-cards" role="radiogroup" aria-label="What the dashboard is about">
              {SCOPES.map((c) => (
                <button
                  key={c.id}
                  role="radio"
                  aria-checked={scope === c.id}
                  aria-label={`${c.title}: ${c.sub}`}
                  className={"backend-card" + (scope === c.id ? " active" : "")}
                  onClick={() => setScope(c.id)}
                  disabled={creating}
                >
                  <span className="backend-title">{c.title}</span>
                  <span className="backend-sub">{c.sub}</span>
                </button>
              ))}
            </div>
            {scope !== "dandiset" && (
              <FilePicker dandisetId={picked.identifier} version={preferredVersion(picked).version} value={file} onChange={(f) => { setFile(f); setObjectPath(""); }} />
            )}
            {scope === "object" && file && <ObjectPicker assetId={file.asset_id} value={objectPath} onChange={setObjectPath} />}
            <label className="field-label" htmlFor="instructions">
              Anything the dashboard should focus on? <span className="hint">(optional)</span>
            </label>
            <textarea
              id="instructions"
              rows={4}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={
                scope === "dandiset"
                  ? "e.g. Emphasise behaviour: trial outcomes per session and the animals' running speed. Skip the raw ephys."
                  : scope === "file"
                    ? "e.g. Show the trials on a timeline with licks, and each unit's response to the stimulus."
                    : "e.g. Compare the units' firing rates across brain areas."
              }
              disabled={creating}
            />
            <p className="hint">
              The agent ({aiLabel}) explores {scope === "dandiset" ? "the dandiset's metadata and a few of its NWB files" : scope === "file" ? "the file" : "the object and the file around it"}, then
              builds a first dashboard here. Afterwards you can chat with it to change anything.
            </p>
            {error && <div className="banner error">{error}</div>}
            <div className="confirm-actions">
              {!aiReady && (
                <button className="btn" onClick={onOpenSettings}>
                  Set up AI first
                </button>
              )}
              <button className="btn btn-primary" onClick={create} disabled={creating || !ready}>
                {creating ? "Creating…" : aiReady ? "Create dashboard" : "Create without AI"}
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Pick one NWB file of the dandiset: a filterable list. */
function FilePicker({ dandisetId, version, value, onChange }: { dandisetId: string; version: string; value: Asset | null; onChange: (a: Asset) => void }) {
  const [files, setFiles] = useState<{ total: number; files: Asset[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    let live = true;
    listNwbFiles(dandisetId, version).then((r) => live && setFiles(r), (e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [dandisetId, version]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (files?.files ?? []).filter((f) => !needle || f.path.toLowerCase().includes(needle)).slice(0, 200);
  }, [files, q]);
  if (value)
    return (
      <div className="picked small">
        <div>
          <div className="dandiset-row-name">{sessionLabel(value.path)}</div>
          <div className="dandiset-row-meta">
            <code>{value.path}</code>
            <span>{fmtBytes(value.size)}</span>
          </div>
        </div>
        <button className="link-btn" onClick={() => onChange(null as unknown as Asset)}>
          Change
        </button>
      </div>
    );
  return (
    <div className="file-picker">
      <input className="search-input" type="search" placeholder="Filter files, e.g. sub-YT084 or 2019" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="banner error">{error}</div>}
      {!files && !error && <div className="hint">Listing the NWB files…</div>}
      {files && !files.files.length && <div className="hint">This dandiset has no NWB files.</div>}
      <div className="pick-list" role="listbox" aria-label="NWB files">
        {shown.map((f) => (
          <button key={f.asset_id} role="option" aria-selected={false} className="pick-row" onClick={() => onChange(f)} title={f.path}>
            <span className="pick-row-main">{f.path}</span>
            <span className="muted">{fmtBytes(f.size)}</span>
          </button>
        ))}
      </div>
      {files && (
        <div className="hint">
          {files.files.length.toLocaleString()} NWB files{files.total > files.files.length ? ` (first ${files.files.length.toLocaleString()} of ${files.total.toLocaleString()})` : ""}
          {shown.length < files.files.length ? `; ${shown.length.toLocaleString()} shown` : ""}
        </div>
      )}
    </div>
  );
}

/** Pick an object inside an NWB file: browse its groups (with neurodata types and shapes), or type a path. */
function ObjectPicker({ assetId, value, onChange }: { assetId: string; value: string; onChange: (p: string) => void }) {
  return (
    <div className="object-picker">
      <div className="key-row">
        <input placeholder="/units, /intervals/trials, /processing/behavior/…" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </div>
      <div className="object-tree">
        <TreeLevel assetId={assetId} path="/" depth={0} value={value} onPick={onChange} />
      </div>
    </div>
  );
}

function TreeLevel({ assetId, path, depth, value, onPick }: { assetId: string; path: string; depth: number; value: string; onPick: (p: string) => void }) {
  const [kids, setKids] = useState<NwbChild[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    nwbChildrenOf(assetId, path).then((k) => live && setKids(k), (e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [assetId, path]);
  if (error) return <div className="banner error">{error}</div>;
  if (!kids) return <div className="hint" style={{ paddingLeft: depth * 14 }}>{depth ? "…" : "Opening the file…"}</div>;
  return (
    <ul className="tree" style={{ paddingLeft: depth ? 14 : 0 }}>
      {kids.map((k) => (
        <TreeNode key={k.path} assetId={assetId} node={k} depth={depth} value={value} onPick={onPick} />
      ))}
    </ul>
  );
}

function TreeNode({ assetId, node, depth, value, onPick }: { assetId: string; node: NwbChild; depth: number; value: string; onPick: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = value.replace(/\/+$/, "") === node.path;
  return (
    <li>
      <div className={"tree-row" + (selected ? " selected" : "")}>
        <button className="tree-caret" onClick={() => setOpen(!open)} disabled={!node.hasChildren} aria-label={open ? "Collapse" : "Expand"}>
          {node.hasChildren ? (open ? "▾" : "▸") : "·"}
        </button>
        <button className="tree-name" onClick={() => onPick(node.path)} title={node.description ?? node.path}>
          <code>{node.name}</code>
          {node.type && <span className="tag">{node.type}</span>}
          {node.shape && node.shape.length > 0 && <span className="muted">[{node.shape.join("×")}]</span>}
        </button>
      </div>
      {open && <TreeLevel assetId={assetId} path={node.path} depth={depth + 1} value={value} onPick={onPick} />}
    </li>
  );
}
