// The dashboard shell: header, routing and the panel grid. The panels themselves are listed in
// src/layout.tsx; this file rarely needs to change.
import { useEffect } from "react";
import { DASHBOARD } from "./dashboard.config";
import { DandisetContext, DashboardGrid, dandisetUrl, neurosiftDandisetUrl, overviewHref, useDandiset, useRoute } from "@figlets/lib1/dandi";
import { assetPage, overview } from "./layout";

export default function App() {
  return (
    <DandisetContext.Provider value={{ dandisetId: DASHBOARD.dandisetId, version: DASHBOARD.version }}>
      <Shell />
    </DandisetContext.Provider>
  );
}

function Shell() {
  const route = useRoute();
  const meta = useDandiset();
  const title = DASHBOARD.title || meta.data?.name || `Dandiset ${DASHBOARD.dandisetId}`;
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    window.scrollTo(0, 0); // (braces: scrollTo returns a Promise in newer browsers, which React would call as a cleanup)
  }, [route]);

  return (
    <div className="dash">
      <header className="dash-header">
        <div className="dash-title-block">
          <h1 className="dash-title">{title}</h1>
          <div className="dash-sub">
            <span>DANDI:{DASHBOARD.dandisetId}</span>
            <span className="dash-sep">·</span>
            <span>{DASHBOARD.version === "draft" ? "draft" : `version ${DASHBOARD.version}`}</span>
            <span className="dash-sep">·</span>
            <a href={dandisetUrl(DASHBOARD.dandisetId, DASHBOARD.version)} target="_blank" rel="noreferrer">
              DANDI Archive ↗
            </a>
            <a href={neurosiftDandisetUrl(DASHBOARD.dandisetId)} target="_blank" rel="noreferrer">
              Neurosift ↗
            </a>
          </div>
        </div>
      </header>
      {route.page === "asset" && (
        <nav className="dash-crumbs">
          <a href={overviewHref}>← Overview</a>
          <span className="dash-sep">/</span>
          <span className="dash-crumb-path">{route.path ?? route.assetId}</span>
        </nav>
      )}
      <main className="dash-main">
        {route.page === "overview" ? (
          <DashboardGrid panels={overview} />
        ) : (
          <DashboardGrid key={route.assetId} panels={assetPage({ assetId: route.assetId, path: route.path })} />
        )}
      </main>
      <footer className="dash-footer">
        Data from the <a href="https://dandiarchive.org" target="_blank" rel="noreferrer">DANDI Archive</a>, read in
        your browser. Built with <a href="https://github.com/figlets/lib1" target="_blank" rel="noreferrer">figlets</a>.
      </footer>
    </div>
  );
}
