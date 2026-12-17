// The landing page: what Figlets Studio does, how to start, and ready-made starting points to try.
import { useEffect, useRef, useState } from "react";
import { EXAMPLES, EXAMPLE_GROUPS, type Example } from "../lib/examples";
import { subjectLabel } from "../lib/subject";
import { subjectOf, type ProjectSummary } from "../lib/storage";

interface Props {
  aiReady: boolean;
  aiLabel: string;
  projects: ProjectSummary[];
  busy: boolean;
  onTry: (e: Example) => Promise<void>;
  onNew: () => void;
  onOpen: (id: string) => void;
  onSettings: () => void;
}

export default function Landing({ aiReady, aiLabel, projects, busy, onTry, onNew, onOpen, onSettings }: Props) {
  const [chosen, setChosen] = useState<Example | null>(null);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const callout = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chosen) callout.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [chosen]);

  const go = async (e: Example) => {
    setCreating(e.id);
    setError(null);
    try {
      await onTry(e);
    } catch (err) {
      setError((err as Error)?.message ?? String(err));
      setCreating(null);
    }
  };
  const pick = (e: Example) => {
    if (busy || creating) return;
    if (aiReady) go(e);
    else setChosen(e);
  };

  return (
    <section className="landing">
      <div className="landing-inner">
        <header className="landing-hero">
          <h1>Figlets Studio</h1>
          <p>
            Interactive dashboards for scientific data, designed with an AI agent. Pick a starting point, watch the
            agent explore the data and build a dashboard live, then chat with it to change anything.
          </p>
          <div className="dev-note">
            In development. For now the data comes from the DANDI Archive; other sources are coming. Try the examples
            below and see what works, what breaks and what surprises you.
          </div>
        </header>

        <ol className="landing-steps">
          <li className={aiReady ? "done" : ""}>
            <span className="step-num">1</span>
            <div>
              <strong>Connect an AI</strong>
              <span>{aiReady ? `Ready: ${aiLabel}` : "Your Claude Code subscription, or an OpenRouter key"}</span>
              <button className={aiReady ? "link-btn" : "btn btn-small btn-primary"} onClick={onSettings}>
                {aiReady ? "Change" : "Set up AI"}
              </button>
            </div>
          </li>
          <li>
            <span className="step-num">2</span>
            <div>
              <strong>Pick a starting point</strong>
              <span>An example below, or any dandiset, file or object on DANDI</span>
              <button className="link-btn" onClick={onNew} disabled={busy}>
                Choose your own…
              </button>
            </div>
          </li>
          <li>
            <span className="step-num">3</span>
            <div>
              <strong>Refine and share</strong>
              <span>Chat to add panels or change views; publish to figpack for a shareable link</span>
            </div>
          </li>
        </ol>

        {chosen && !aiReady && (
          <div className="landing-callout" role="alert" ref={callout}>
            <div>
              <strong>{chosen.title}</strong>: the agent designs it once an AI is connected. You can also create just the
              starter dashboard (generic panels) and connect an AI later.
            </div>
            <div className="landing-callout-actions">
              <button className="btn btn-primary" onClick={onSettings}>
                Set up AI
              </button>
              <button className="btn" onClick={() => go(chosen)} disabled={!!creating}>
                Create the starter only
              </button>
              <button className="link-btn" onClick={() => setChosen(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {error && <div className="banner error">{error}</div>}

        {EXAMPLE_GROUPS.map((g) => (
          <div key={g.title} className="example-group">
            <h2>
              {g.title} <span>{g.sub}</span>
            </h2>
            <div className="example-grid">
              {EXAMPLES.filter(g.test).map((e) => (
                <button
                  key={e.id}
                  className={"example-card" + (creating === e.id ? " creating" : "")}
                  onClick={() => pick(e)}
                  disabled={busy || (!!creating && creating !== e.id)}
                  title={`Suggested focus: ${e.guidance}`}
                >
                  <span className="example-title">{e.title}</span>
                  <span className="example-blurb">{e.blurb}</span>
                  <span className="example-meta">
                    <span className="example-tags">
                      {e.tags.map((t) => (
                        <span key={t} className="tag">
                          {t}
                        </span>
                      ))}
                    </span>
                    <span className="example-where">{subjectLabel(e.subject)}</span>
                  </span>
                  <span className="example-go">{creating === e.id ? "Creating…" : aiReady ? "Try it →" : "Try it"}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        {projects.length > 0 && (
          <div className="example-group">
            <h2>
              Your dashboards <span>Saved in this browser</span>
            </h2>
            <div className="recent-list">
              {projects.slice(0, 8).map((p) => (
                <button key={p.id} className="recent-row" onClick={() => onOpen(p.id)} disabled={busy}>
                  <span className="recent-name">{p.name}</span>
                  <span className="muted">
                    {p.dandisetId ? subjectLabel(subjectOf({ ...p, dandisetVersion: "" })) : ""} · {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
