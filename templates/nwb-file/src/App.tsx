// The dashboard shell: header and the panel grid. The panels themselves are listed in src/layout.tsx;
// this file rarely needs to change.
import { useEffect } from "react";
import {
  DandisetContext,
  DashboardGrid,
  dandisetUrl,
  fmtBytes,
  neurosiftUrl,
  parsePath,
  useAssetMeta,
} from "@figlets/lib1/dandi";
import { DASHBOARD } from "./dashboard.config";
import { panels } from "./layout";

export default function App() {
  return (
    <DandisetContext.Provider value={{ dandisetId: DASHBOARD.dandisetId, version: DASHBOARD.version }}>
      <Shell />
    </DandisetContext.Provider>
  );
}

function Shell() {
  const meta = useAssetMeta(DASHBOARD.assetId);
  const path = DASHBOARD.path || meta.data?.path || "";
  const p = parsePath(path);
  const auto = [p.subject && `Subject ${p.subject}`, p.session && `session ${p.session}`].filter(Boolean).join(", ") || p.name || "NWB file";
  const title = DASHBOARD.title || (DASHBOARD.objectPath ? `${DASHBOARD.objectPath.split("/").pop()} · ${auto}` : auto);
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <div className="dash">
      <header className="dash-header">
        <div className="dash-title-block">
          <h1 className="dash-title">{title}</h1>
          <div className="dash-sub">
            <span className="dash-crumb-path">{path || DASHBOARD.assetId}</span>
            {DASHBOARD.objectPath && (
              <>
                <span className="dash-sep">·</span>
                <code>{DASHBOARD.objectPath}</code>
              </>
            )}
            {meta.data?.contentSize ? (
              <>
                <span className="dash-sep">·</span>
                <span>{fmtBytes(meta.data.contentSize)}</span>
              </>
            ) : null}
            <span className="dash-sep">·</span>
            <a href={dandisetUrl(DASHBOARD.dandisetId, DASHBOARD.version)} target="_blank" rel="noreferrer">
              DANDI:{DASHBOARD.dandisetId} ↗
            </a>
            <a href={neurosiftUrl(DASHBOARD.dandisetId, DASHBOARD.version, DASHBOARD.assetId)} target="_blank" rel="noreferrer">
              Neurosift ↗
            </a>
          </div>
        </div>
      </header>
      <main className="dash-main">
        <DashboardGrid panels={panels} />
      </main>
      <footer className="dash-footer">
        Data from the <a href="https://dandiarchive.org" target="_blank" rel="noreferrer">DANDI Archive</a>, read in
        your browser. Built with <a href="https://github.com/figlets/lib1" target="_blank" rel="noreferrer">figlets</a>.
      </footer>
    </div>
  );
}
