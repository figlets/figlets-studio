// Projects (files + chat history) live in IndexedDB; settings in localStorage.
import type { FileMap } from "./template";
import type { ChatMessage } from "./agent";
import type { FigpackPublish } from "./figpack";
import type { Subject } from "./subject";

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  files: FileMap;
  messages: ChatMessage[];
  publishes?: FigpackPublish[]; // every figpack publish, oldest first
  /** What the dashboard is about (missing in projects made before subjects: the whole dandiset). */
  subject?: Subject;
  dandisetId: string;
  dandisetVersion: string;
  dandisetName?: string;
  /** Claude Code: the session this dashboard's conversation continues, and how many messages it has seen. */
  claudeSessionId?: string;
  claudeSeen?: number;
  /** The first design request is still to be sent (set at creation, cleared once it starts). */
  pendingDesign?: string;
}

export type ProjectSummary = Pick<Project, "id" | "name" | "createdAt" | "updatedAt" | "dandisetId" | "subject">;

const DB_NAME = "figlets-studio";
const STORE = "projects";

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const all = await tx<Project[]>("readonly", (s) => s.getAll());
  return all
    .map(({ id, name, createdAt, updatedAt, dandisetId, subject }) => ({ id, name, createdAt, updatedAt, dandisetId, subject }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getProject(id: string): Promise<Project | undefined> {
  return tx<Project | undefined>("readonly", (s) => s.get(id));
}

export async function saveProject(p: Project): Promise<void> {
  await tx("readwrite", (s) => s.put(p));
}

export async function deleteProject(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id));
}

// ---- settings ----

export type Backend = "openrouter" | "claude-code";

export interface Settings {
  backend: Backend;
  apiKey: string; // OpenRouter
  model: string; // OpenRouter model; empty = pick the default once the model list loads
  claudeModel: string; // Claude Code model alias ("sonnet", "opus"…); empty = the CLI's default
  figpackApiKey: string;
}

const DEFAULT_SETTINGS: Settings = {
  backend: "openrouter",
  apiKey: "",
  model: "",
  claudeModel: "",
  figpackApiKey: "",
};

const SETTINGS_KEY = "figlets-studio:settings";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      const pick = (k: keyof Settings) => (typeof s[k] === "string" ? s[k] : DEFAULT_SETTINGS[k]);
      return {
        backend: s.backend === "claude-code" ? "claude-code" : "openrouter",
        apiKey: pick("apiKey"),
        model: pick("model"),
        claudeModel: pick("claudeModel"),
        figpackApiKey: pick("figpackApiKey"),
      };
    }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

/** A project's subject (projects made before subjects are about the whole dandiset). */
export function subjectOf(p: Pick<Project, "subject" | "dandisetId" | "dandisetVersion" | "dandisetName">): Subject {
  return p.subject ?? { kind: "dandiset", dandisetId: p.dandisetId, version: p.dandisetVersion, name: p.dandisetName };
}
