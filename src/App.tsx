import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { runOpenRouter, transcript, type ChatMessage } from "./lib/agent";
import { helper, runClaude } from "./lib/helper";
import { startRemoteControl, useRemoteBusy, type RemoteHost } from "./lib/remote";
import { runtime } from "./lib/runtime";
import { deleteProject, getProject, listProjects, loadSettings, saveProject, saveSettings, subjectOf, type Project, type ProjectSummary, type Settings } from "./lib/storage";
import { subjectFromConfig, subjectTitle, type Subject } from "./lib/subject";
import { dashboardFiles } from "./lib/template";
import { initialPrompt, systemPrompt } from "./lib/prompt";
import { fetchFigureSource, publishToFigpack, refreshFigure, type FigpackPublish } from "./lib/figpack";
import { completeOAuthIfPresent, defaultModel, fetchModels, formatPrice, type ModelInfo } from "./lib/openrouter";
import Sidebar from "./components/Sidebar";
import Chat from "./components/Chat";
import PreviewPanel from "./components/PreviewPanel";
import SettingsModal, { type SettingsFocus } from "./components/SettingsModal";
import NewDashboardModal from "./components/NewDashboardModal";
import Landing from "./components/Landing";
import Splitter, { useStoredSize } from "./components/Splitter";

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [running, setRunning] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState<SettingsFocus>(false);
  const [newOpen, setNewOpen] = useState(false);
  const [publishStatus, setPublishStatus] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const rt = useSyncExternalStore(runtime.subscribe, runtime.getState);
  // Pane sizes (drag the dividers; remembered in this browser)
  // The sidebar starts at its narrowest unless the window has ample room.
  const [sidebarW, setSidebarW, resetSidebarW] = useStoredSize("sidebar", () => (window.innerWidth >= 1500 ? 220 : 150));
  const [chatW, setChatW, resetChatW] = useStoredSize("chat", () => 400);
  const [previewH, setPreviewH, resetPreviewH] = useStoredSize("previewHeight", () => Math.round(window.innerHeight * 0.5));
  const link = useSyncExternalStore(helper.subscribe, helper.getState);

  const projectRef = useRef<Project | null>(null);
  projectRef.current = project;
  const abortRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);

  const setSettings = useCallback((patch: Partial<Settings>) => {
    setSettingsState((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const refreshList = useCallback(async () => setProjects(await listProjects()), []);

  // The landing page shows at startup and whenever the user goes "home"; an open dashboard stays loaded.
  const [home, setHome] = useState(true);

  const openProject = useCallback(async (p: Project) => {
    setHome(false);
    setProject(p);
    projectRef.current = p;
    return runtime.open(p.id, p.files);
  }, []);

  // ---- startup: OAuth callback, pairing link, model catalog, dashboards ----
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    completeOAuthIfPresent()
      .then((key) => {
        if (key) {
          setSettings({ apiKey: key, backend: "openrouter" });
          setNotice("Connected to OpenRouter.");
        }
      })
      .catch((e) => setNotice(String(e.message ?? e)));

    // The helper prints a link with #pair=<code>: connect, switch to Claude Code, and drop the code from the URL.
    const pair = /[#&]pair=([\w-]+)/.exec(location.hash)?.[1];
    if (pair) {
      history.replaceState(null, "", location.pathname + location.search);
      setSettings({ backend: "claude-code" });
      helper.connect(pair);
    } else {
      helper.resume();
    }

    fetchModels()
      .then((list) => {
        setModels(list);
        setSettingsState((s) => {
          if (s.model && list.some((m) => m.id === s.model)) return s;
          const next = { ...s, model: defaultModel(list) };
          saveSettings(next);
          return next;
        });
      })
      .catch((e) => setModelsError(String(e.message ?? e)));

    (async () => {
      setProjects(await listProjects());
    })();
  }, [openProject, setSettings]);

  // ---- persistence ----
  const persist = useCallback(
    async (patch: Partial<Project>) => {
      const cur = projectRef.current;
      if (!cur) return;
      const next = { ...cur, ...patch, updatedAt: Date.now() };
      projectRef.current = next;
      setProject(next);
      await saveProject(next);
      refreshList();
    },
    [refreshList],
  );

  const snapshotTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleSnapshot = useCallback(() => {
    clearTimeout(snapshotTimer.current);
    snapshotTimer.current = setTimeout(async () => {
      try {
        await persist({ files: await runtime.snapshot() });
      } catch {
        /* sandbox restarting */
      }
    }, 400);
  }, [persist]);

  // ---- AI backend ----
  const modelInfo = models?.find((m) => m.id === settings.model) ?? null;
  const claude = settings.backend === "claude-code";
  const aiReady = claude ? link.status === "connected" && !!link.claudeVersion && !link.mismatch : !!settings.apiKey && !!settings.model;
  const aiLabel = claude
    ? `Claude Code · ${settings.claudeModel || "default model"}`
    : modelInfo
      ? `${modelInfo.name} · ${formatPrice(modelInfo.promptPrice)} / ${formatPrice(modelInfo.completionPrice)}`
      : settings.model || "Choose a model";

  const send = async (text: string, opts: { auto?: boolean } = {}) => {
    const cur = projectRef.current;
    if (!cur || runningRef.current) return;
    if (!aiReady) {
      setSettingsOpen("ai");
      return;
    }
    const userMsg: ChatMessage = { role: "user", content: text, ...(opts.auto ? { _meta: { auto: true as const } } : {}) };
    const history: ChatMessage[] = [...cur.messages, userMsg];
    runningRef.current = true;
    setRunning(true);
    await persist({ messages: history, pendingDesign: undefined });

    const controller = new AbortController();
    abortRef.current = controller;
    const common = {
      system: systemPrompt(subjectOf(cur)),
      tools: { dandisetId: cur.dandisetId, version: cur.dandisetVersion, subject: subjectOf(cur), vision: claude ? true : modelInfo?.vision },
      signal: controller.signal,
      onUpdate: (messages: ChatMessage[]) => {
        if (projectRef.current?.id === cur.id) {
          projectRef.current = { ...projectRef.current, messages };
          setProject(projectRef.current);
        }
      },
      onFilesChanged: scheduleSnapshot,
    };
    try {
      if (claude) {
        // A Claude Code session remembers its own turns. Turns it hasn't seen (another backend's, or all of
        // them for a new session) go along as context.
        const runOnce = async (sessionId: string | undefined) => {
          const unseen = sessionId ? cur.messages.slice(cur.claudeSeen ?? cur.messages.length) : cur.messages;
          const context = transcript(unseen);
          const prompt = context ? `[Earlier in this conversation, for context:]\n${context}\n\n[The new request:]\n${text}` : text;
          return runClaude({ ...common, history, prompt, model: settings.claudeModel, sessionId });
        };
        let res = await runOnce(cur.claudeSessionId);
        const last = res.history[res.history.length - 1];
        if (cur.claudeSessionId && last?.role === "assistant" && /No conversation found/i.test(last._meta?.error ?? "")) {
          res = await runOnce(undefined); // the session lives on another computer or was deleted: start a new one
        }
        await persist({ messages: res.history, claudeSessionId: res.sessionId, claudeSeen: res.history.length });
      } else {
        const final = await runOpenRouter({ ...common, history, apiKey: settings.apiKey, model: settings.model });
        await persist({ messages: final });
      }
      // Reinstalls and restarts the dev server only if package.json's dependencies changed.
      await runtime.syncDependencies().catch(() => {});
      scheduleSnapshot();
    } finally {
      runningRef.current = false;
      setRunning(false);
      abortRef.current = null;
    }
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  // The first design request starts as soon as the sandbox is up (its first steps only read DANDI).
  useEffect(() => {
    const p = project;
    if (!p?.pendingDesign || running || !aiReady) return;
    if (rt.projectId !== p.id || rt.status === "idle" || rt.status === "booting" || rt.status === "error") return;
    sendRef.current(p.pendingDesign, { auto: true });
  }, [project, running, aiReady, rt.projectId, rt.status]);

  const stop = () => abortRef.current?.abort();

  // ---- dashboards ----
  /** `design: false` leaves the starter as it is (a Claude Code session outside the browser designs it). */
  const createDashboard = async (d: { subject: Subject; instructions?: string; ideas?: string; name?: string; design?: boolean }) => {
    const now = Date.now();
    const s = d.subject;
    const p: Project = {
      id: crypto.randomUUID(),
      name: d.name || subjectTitle(s),
      createdAt: now,
      updatedAt: now,
      files: await dashboardFiles(s),
      messages: [],
      subject: s,
      dandisetId: s.dandisetId,
      dandisetVersion: s.version,
      dandisetName: s.kind === "dandiset" ? s.name : s.dandisetName,
      pendingDesign: aiReady && d.design !== false ? initialPrompt(s, { instructions: d.instructions, ideas: d.ideas }) : undefined,
    };
    await saveProject(p);
    await refreshList();
    setNewOpen(false);
    openProject(p);
    return p;
  };

  const designNow = () => {
    const cur = projectRef.current;
    if (!cur) return;
    send(initialPrompt(subjectOf(cur)), { auto: true });
  };

  const handleImport = async (url: string) => {
    const { source, figureUrl } = await fetchFigureSource(url);
    const subject = subjectFromConfig(source.files);
    if (!subject) throw new Error("This figure's source isn't a Figlets Studio dashboard (no src/dashboard.config.ts).");
    const { dandisetId, version } = subject;
    const now = Date.now();
    const p: Project = {
      id: crypto.randomUUID(),
      name: source.name || subjectTitle(subject),
      createdAt: now,
      updatedAt: now,
      files: source.files,
      messages: [
        {
          role: "assistant",
          content: `Imported this dashboard from the figpack figure ${figureUrl} (published ${new Date(source.createdAt).toLocaleString()}). Tell me what you'd like to change.`,
        },
      ],
      subject,
      dandisetId,
      dandisetVersion: version,
    };
    await saveProject(p);
    await refreshList();
    openProject(p);
  };

  const handleSelect = async (id: string) => {
    if (id === project?.id) {
      setHome(false);
      return;
    }
    if (running || publishStatus) return;
    const p = await getProject(id);
    if (p) openProject(p);
  };

  const handleRename = async (id: string, name: string) => {
    const p = id === project?.id ? project : await getProject(id);
    if (!p) return;
    const next = { ...p, name: name.trim() || p.name };
    if (id === project?.id) {
      setProject(next);
      projectRef.current = next;
    }
    await saveProject(next);
    refreshList();
  };

  const handleDelete = async (id: string) => {
    await deleteProject(id);
    const list = await listProjects();
    setProjects(list);
    if (id === project?.id) {
      if (list.length) {
        const p = await getProject(list[0].id);
        if (p) openProject(p);
      } else {
        setProject(null);
        projectRef.current = null;
      }
    }
  };

  /** Start a fresh conversation; the dashboard's files, preview and publishes stay as they are. */
  const clearChat = async () => {
    const cur = projectRef.current;
    if (!cur || running || !cur.messages.length) return;
    if (!confirm("Clear this chat? The dashboard and its files stay as they are; only the conversation is removed.")) return;
    await persist({ messages: [], claudeSessionId: undefined, claudeSeen: undefined });
  };

  // ---- publish ----
  const publish = async (): Promise<FigpackPublish | string> => {
    const cur = projectRef.current;
    if (!cur) return "No dashboard is open.";
    if (publishStatus) return "A publish is already in progress.";
    if (!settings.figpackApiKey) {
      setSettingsOpen("figpack");
      return "No figpack API key is set.";
    }
    setPublishError(null);
    setPublishStatus(runtime.getState().activity ? "Waiting for the sandbox…" : "Building…");
    try {
      const { files, source } = await runtime.buildForPublish("./", () => setPublishStatus("Building…"));
      const pub = await publishToFigpack({ apiKey: settings.figpackApiKey, files, title: cur.name, source, onStatus: setPublishStatus });
      await persist({ files: source, publishes: [...(projectRef.current?.publishes ?? []), pub] });
      setNotice(pub.sourceError ? `Published, but the source wasn't included, so this figure can't be imported. ${pub.sourceError}` : "Published to figpack.");
      return pub;
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      setPublishError(msg);
      return msg;
    } finally {
      setPublishStatus(null);
    }
  };

  // Pick up pins/renewals made in figpack-manage for the open dashboard's figures.
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    const cur = project;
    if (!cur || refreshedFor.current === cur.id) return;
    refreshedFor.current = cur.id;
    if (!cur.publishes?.length || !settings.figpackApiKey) return;
    Promise.all(cur.publishes.slice(-10).map((p) => refreshFigure(settings.figpackApiKey, p).catch(() => p))).then((updated) => {
      if (projectRef.current?.id !== cur.id) return;
      const before = projectRef.current.publishes ?? [];
      const all = before.map((p) => updated.find((u) => u.figureUrl === p.figureUrl) ?? p);
      if (JSON.stringify(all) !== JSON.stringify(before)) persist({ publishes: all });
    });
  }, [project, settings.figpackApiKey, persist]);

  const sandboxUp = !!project && rt.projectId === project.id && rt.status !== "idle" && rt.status !== "booting";

  // ---- outside control: Claude Code sessions in a terminal, through the helper (remote.ts) ----
  const remoteBusy = useRemoteBusy();
  const publishingRef = useRef(false);
  publishingRef.current = !!publishStatus;
  const hostRef = useRef<RemoteHost | null>(null);
  hostRef.current = {
    current: () => projectRef.current,
    busy: () =>
      runningRef.current
        ? "The agent in the Figlets Studio tab is working on this dashboard."
        : publishingRef.current
          ? "The dashboard is being published from the tab."
          : null,
    show: () => setHome(false),
    open: async (id) => {
      if (projectRef.current?.id === id) {
        setHome(false);
        return;
      }
      const p = await getProject(id);
      if (!p) throw new Error(`No dashboard ${id}.`);
      openProject(p);
    },
    create: (subject, name) => createDashboard({ subject, name, design: false }),
    publish,
    updateMessages: (projectId, fn) => {
      const cur = projectRef.current;
      if (cur?.id !== projectId) return;
      persist({ messages: fn(cur.messages) });
    },
    filesChanged: scheduleSnapshot,
  };
  useEffect(
    () =>
      startRemoteControl({
        current: () => hostRef.current!.current(),
        busy: () => hostRef.current!.busy(),
        show: () => hostRef.current!.show(),
        open: (id) => hostRef.current!.open(id),
        create: (s, n) => hostRef.current!.create(s, n),
        publish: () => hostRef.current!.publish(),
        updateMessages: (id, fn) => hostRef.current!.updateMessages(id, fn),
        filesChanged: () => hostRef.current!.filesChanged(),
      }),
    [],
  );

  return (
    <div
      className={"app" + (home ? " home" : "")}
      style={{ "--sidebar-w": `${sidebarW}px`, "--chat-w": `${chatW}px`, "--preview-h": `${previewH}px` } as CSSProperties}
    >
      <Splitter
        direction="x"
        className="split-sidebar"
        label="Sidebar width"
        value={sidebarW}
        min={150}
        max={() => Math.min(420, window.innerWidth - chatW - 320)}
        onChange={setSidebarW}
        onReset={resetSidebarW}
      />
      <Splitter
        direction="x"
        className="split-chat"
        label="Chat width"
        value={chatW}
        min={280}
        max={() => window.innerWidth - sidebarW - 320}
        onChange={setChatW}
        onReset={resetChatW}
      />
      <Splitter
        direction="y"
        className="split-preview"
        label="Preview height"
        value={previewH}
        min={160}
        max={() => window.innerHeight - 200}
        invert
        onChange={setPreviewH}
        onReset={resetPreviewH}
      />
      <Sidebar
        projects={projects}
        currentId={home ? null : project?.id ?? null}
        onHome={() => setHome(true)}
        disabled={running || !!publishStatus}
        settings={settings}
        onNew={() => setNewOpen(true)}
        onImport={handleImport}
        onSelect={handleSelect}
        onRename={handleRename}
        onDelete={handleDelete}
        onSettings={() => setSettingsOpen("ai")}
      />
      {home && (
        <Landing
          aiReady={aiReady}
          aiLabel={aiLabel}
          projects={projects}
          busy={running || !!publishStatus}
          onTry={async (e) => void (await createDashboard({ subject: e.subject, ideas: e.guidance }))}
          onNew={() => setNewOpen(true)}
          onOpen={handleSelect}
          onSettings={() => setSettingsOpen("ai")}
        />
      )}
      <Chat
        project={project}
        onClear={clearChat}
        running={running}
        remoteBusy={remoteBusy}
        canSend={sandboxUp}
        aiReady={aiReady}
        aiLabel={aiLabel}
        onSend={(t) => send(t)}
        onStop={stop}
        onOpenSettings={() => setSettingsOpen("ai")}
        onNew={() => setNewOpen(true)}
        onDesign={designNow}
      />
      <PreviewPanel
        runtime={rt}
        files={project?.files ?? {}}
        projectName={project?.name ?? "dashboard"}
        publishes={project?.publishes ?? []}
        publishStatus={publishStatus}
        publishError={publishError}
        onPublish={publish}
        onDismissPublishError={() => setPublishError(null)}
      />
      {newOpen && (
        <NewDashboardModal
          aiReady={aiReady}
          aiLabel={aiLabel}
          onCreate={async (d) => void (await createDashboard(d))}
          onOpenSettings={() => setSettingsOpen("ai")}
          onClose={() => setNewOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          focus={settingsOpen}
          models={models}
          modelsError={modelsError}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {notice && (
        <div className="toast" role="status" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}
    </div>
  );
}
