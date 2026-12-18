#!/usr/bin/env node
// Figlets Studio helper: lets the Figlets Studio web page run its agent on your own,
// locally installed Claude Code (your Claude subscription), instead of an OpenRouter key.
// It also lets Claude Code sessions you run yourself (in a terminal) work on the dashboard open in the tab.
//
//   browser tab ──ws://127.0.0.1:<port>──▶ this process ──spawns──▶ claude -p (your login)
//        ▲                                     │ ▲
//        └──── tool calls (files, preview, ◀───┘ └── MCP over http://127.0.0.1:<port>/mcp/<secret>
//              DANDI) run in the tab
//
// The page starts each agent turn: it sends the prompt, the system prompt and the list of tools.
// We run the unmodified `claude` CLI headless with every built-in tool switched off (--tools ""),
// so Claude cannot read or change anything on this computer. Its only tools are the page's, served
// here over MCP; each call is relayed to the tab, which runs it in its in-browser sandbox.
//
// Your own Claude Code sessions (optional): the figlets-studio Claude Code plugin (plugin/) relays to the
// endpoint http://127.0.0.1:<port>/ext/<token>, finding the port in ~/.figlets-studio-helper/helper.json
// (or `claude mcp add` that URL yourself). Its tools (the same ones, plus opening, creating and publishing
// dashboards) are run by the paired tab on the dashboard open there. The token is kept in
// ~/.figlets-studio-helper/ext-token, so the command stays valid across restarts.
//
// Security: we listen on 127.0.0.1 only; WebSocket connections must come from an allowed page
// origin and present the pairing code; the MCP endpoints are at secret paths (a random per-process one for
// the claude processes we start, the stored ext token for your own sessions) and refuse browser requests
// (any Origin header). Your Claude credentials are never read or forwarded: the
// claude CLI uses its own stored login.
//
// Options (flags or environment variables):
//   --port <n>            FIGLETS_STUDIO_HELPER_PORT    first port to try (default 51755; tries the next 9 too)
//   --allow-origin <url>  FIGLETS_STUDIO_ORIGINS        extra allowed page origins (comma-separated in the env var)
//   --token <secret>      FIGLETS_STUDIO_HELPER_TOKEN   fixed pairing secret (starts with a letter), so the code survives restarts
//   --claude <path>       FIGLETS_STUDIO_CLAUDE         the claude executable (default: "claude" on PATH)
//   --use-api-key                                           keep ANTHROPIC_API_KEY if set (default: removed, so
//                                                           your subscription login is used)
//                         FIGLETS_STUDIO_HELPER_DIR     where the helper keeps its files (default ~/.figlets-studio-helper)
import { spawn, execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";

const VERSION =
  typeof __HELPER_VERSION__ === "string"
    ? __HELPER_VERSION__
    : JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
// Bump when the messages between the helper and the page change incompatibly (src/lib/helper.ts checks it).
const PROTOCOL = 1;
const DEFAULT_ORIGINS = [
  "https://figlets.github.io",
  "http://localhost:5337",
  "http://127.0.0.1:5337",
  "http://localhost:5338",
  "http://127.0.0.1:5338",
];
const APP_URL = "https://figlets.github.io/figlets-studio/";

// ---- options ----

function fail(msg) {
  process.stderr.write(`figlets-studio-helper: ${msg}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const o = { port: undefined, origins: [], token: undefined, claude: undefined, useApiKey: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : fail(`${a} needs a value`));
    if (a === "--port") o.port = Number(next());
    else if (a === "--allow-origin") o.origins.push(next());
    else if (a === "--token") o.token = next();
    else if (a === "--claude") o.claude = next();
    else if (a === "--use-api-key") o.useApiKey = true;
    else if (a === "--help" || a === "-h") {
      process.stdout.write(
        "Usage: figlets-studio-helper [--port N] [--allow-origin URL]... [--token SECRET] [--claude PATH] [--use-api-key]\n" +
          "Lets the Figlets Studio web page run its agent on your local Claude Code login.\n",
      );
      process.exit(0);
    } else if (a === "--version") {
      process.stdout.write(VERSION + "\n");
      process.exit(0);
    } else fail(`Unknown option: ${a}`);
  }
  return o;
}

const args = parseArgs(process.argv.slice(2));
const firstPort = args.port ?? Number(process.env.FIGLETS_STUDIO_HELPER_PORT || 51755);
if (!Number.isInteger(firstPort) || firstPort < 1024 || firstPort > 65525) fail(`Invalid port: ${firstPort}`);
const CLAUDE = args.claude ?? process.env.FIGLETS_STUDIO_CLAUDE ?? "claude";
const allowedOrigins = new Set(
  [...DEFAULT_ORIGINS, ...args.origins, ...(process.env.FIGLETS_STUDIO_ORIGINS ?? "").split(",")]
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean),
);

const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alikes
const randomSecret = (n, chars = alphabet) => Array.from(randomBytes(n), (b) => chars[b % chars.length]).join("");
// The pairing code is the port's digits followed by the secret, with no separator, so a double-click in a
// terminal selects all of it. The secret starts with a letter, which marks where the port ends.
const secret = (args.token ?? process.env.FIGLETS_STUDIO_HELPER_TOKEN ?? "").trim() || randomSecret(12, "abcdefghjkmnpqrstuvwxyz");
if (!/^[a-z][a-z0-9]{5,63}$/i.test(secret)) fail("The token must start with a letter and be 6-64 letters or digits");
const mcpSecret = randomSecret(24); // path of the MCP endpoint; only the claude processes we start know it

// Claude runs in an empty working directory of its own (its sessions are stored under it, so --resume works).
const HOME_DIR = process.env.FIGLETS_STUDIO_HELPER_DIR || join(homedir(), ".figlets-studio-helper"); // also read by the plugin
const WORKDIR = join(HOME_DIR, "work");
mkdirSync(WORKDIR, { recursive: true });

// The path of the endpoint for the user's own Claude Code sessions: created once and kept, so the
// `claude mcp add` command stays valid. Delete the file to revoke it (a new one is made at the next start).
const EXT_TOKEN_FILE = join(HOME_DIR, "ext-token");
const extToken = (() => {
  try {
    const t = readFileSync(EXT_TOKEN_FILE, "utf8").trim();
    if (/^[a-z0-9]{16,64}$/.test(t)) return t;
  } catch {
    /* first start */
  }
  const t = randomSecret(24);
  writeFileSync(EXT_TOKEN_FILE, t + "\n", { mode: 0o600 });
  return t;
})();
// The tools the tab offers to your own sessions, as it last announced them (cached so that a session started
// before the tab connects still gets the full list).
const EXT_TOOLS_FILE = join(HOME_DIR, "ext-tools.json");
// Where this helper listens, for the Claude Code plugin's MCP server (plugin/figlets-studio-mcp.mjs), which
// relays to whichever helper is running, so its setup doesn't depend on the port.
const HELPER_FILE = join(HOME_DIR, "helper.json");

const log = (msg) => process.stderr.write(`[helper] ${msg}\n`);

function sameSecret(given) {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---- claude CLI ----

let claudeVersion = null;
function checkClaude() {
  return new Promise((resolve) => {
    execFile(CLAUDE, ["--version"], { timeout: 20_000 }, (err, stdout) => {
      claudeVersion = err ? null : String(stdout).trim();
      resolve(claudeVersion);
    });
  });
}

// ---- state: one paired tab, at most one agent run at a time ----

let page = null; // the paired WebSocket
let run = null; // { id, proc, tools, pending: Map<callId, resolve> }
let nextCallId = 1;
// Your own sessions: the tools the tab announced (null: this tab doesn't take outside calls) and calls in flight.
let extTools = null;
const extPending = new Map(); // callId -> resolve
let extCached = null;
try {
  extCached = JSON.parse(readFileSync(EXT_TOOLS_FILE, "utf8"));
} catch {
  /* none yet */
}
const errorResult = (text) => ({ content: [{ type: "text", text }], isError: true });

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function startRun(ws, msg) {
  if (run) return send(ws, { type: "run_error", runId: msg.runId, error: "An agent turn is already running." });
  if (!claudeVersion)
    return send(ws, {
      type: "run_error",
      runId: msg.runId,
      error: `Could not run "${CLAUDE}". Install Claude Code and log in (run \`claude\` once), then restart the helper.`,
    });
  const tools = Array.isArray(msg.tools) ? msg.tools : [];
  const mcpConfig = {
    mcpServers: {
      dashboard: { type: "http", url: `http://127.0.0.1:${port}/mcp/${mcpSecret}` },
    },
  };
  const argv = [
    "-p",
    "--output-format", "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools", "", // no built-in tools: nothing on this computer is reachable
    "--strict-mcp-config", // ignore the user's own MCP servers
    "--mcp-config", JSON.stringify(mcpConfig),
    "--allowedTools", "mcp__dashboard",
    "--setting-sources", "", // no user/project settings, hooks or plugins
    "--system-prompt", String(msg.systemPrompt ?? ""),
  ];
  if (typeof msg.model === "string" && /^[\w.:\-\[\]]{1,80}$/.test(msg.model)) argv.push("--model", msg.model);
  if (typeof msg.sessionId === "string" && /^[0-9a-f-]{36}$/i.test(msg.sessionId)) argv.push("--resume", msg.sessionId);

  const env = { ...process.env, MCP_TOOL_TIMEOUT: "900000", MCP_TIMEOUT: "30000" };
  if (!args.useApiKey) {
    // In -p mode an API key in the environment takes precedence over the subscription login.
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  let proc;
  try {
    proc = spawn(CLAUDE, argv, { cwd: WORKDIR, env, stdio: ["pipe", "pipe", "pipe"] });
  } catch (err) {
    return send(ws, { type: "run_error", runId: msg.runId, error: String(err?.message ?? err) });
  }
  run = { id: msg.runId, proc, tools, pending: new Map(), ws };
  log(`turn ${msg.runId} started${msg.sessionId ? ` (resuming ${msg.sessionId.slice(0, 8)})` : ""}`);
  proc.stdin.end(String(msg.prompt ?? ""));

  let buf = "";
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        send(ws, { type: "event", runId: msg.runId, event: JSON.parse(line) });
      } catch {
        send(ws, { type: "stderr", runId: msg.runId, text: line });
      }
    }
  });
  let stderr = "";
  proc.stderr.on("data", (d) => {
    stderr = (stderr + d).slice(-8000);
  });
  proc.on("error", (err) => {
    stderr += `\n${err.message}`;
  });
  proc.on("close", (code, signal) => {
    if (run?.proc === proc) {
      for (const resolve of run.pending.values()) resolve({ content: [{ type: "text", text: "Cancelled." }], isError: true });
      run = null;
    }
    log(`turn ${msg.runId} ended (${signal ?? `exit ${code}`})`);
    send(ws, { type: "exit", runId: msg.runId, code, signal, stderr: stderr.trim().slice(-4000) });
  });
}

function cancelRun(reason) {
  if (!run) return;
  log(`cancelling turn ${run.id}: ${reason}`);
  run.proc.kill("SIGINT");
  const proc = run.proc;
  setTimeout(() => proc.exitCode === null && proc.kill("SIGKILL"), 4000);
}

// ---- MCP endpoint (Streamable HTTP, JSON responses), used only by the claude processes we start ----

const EXT_INSTRUCTIONS =
  "These tools work on Figlets Studio, open in the user's browser tab: dashboards for scientific data, each a " +
  "React + Vite app running in an in-browser sandbox, built from figlets lib1 components. Call status first. " +
  "Before changing a dashboard, call get_guide once and follow it: it explains the project, its libraries and " +
  "the data tools. The user can watch the tab: your file changes and checks appear in its chat. Use post_message " +
  "for a short note there when the user may be looking at the tab rather than at you.";

async function handleRpc(req, ext) {
  const { id, method, params } = req;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const error = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "figlets-studio", version: VERSION },
        ...(ext ? { instructions: EXT_INSTRUCTIONS } : {}),
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: ((ext ? extTools ?? extCached ?? FALLBACK_EXT_TOOLS : run?.tools) ?? []).map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema ?? { type: "object", properties: {} },
        })),
      });
    case "tools/call": {
      if (ext) return reply(await callExt(params?.name, params?.arguments ?? {}));
      if (!run || !page) return reply({ content: [{ type: "text", text: "The Figlets Studio page is not connected." }], isError: true });
      const callId = nextCallId++;
      const current = run;
      const result = await new Promise((resolve) => {
        current.pending.set(callId, resolve);
        send(current.ws, { type: "tool_call", runId: current.id, callId, name: params?.name, args: params?.arguments ?? {} });
      });
      return reply(result);
    }
    default:
      if (id === undefined || id === null) return null; // a notification
      return error(-32601, `Method not found: ${method}`);
  }
}

// Before the tab has ever announced its tools: one tool that says what to do.
const FALLBACK_EXT_TOOLS = [
  { name: "status", description: "Whether the Figlets Studio tab is connected, and what is open there.", inputSchema: { type: "object", properties: {} } },
];

function callExt(name, args) {
  if (!page) return errorResult(`The Figlets Studio tab isn't connected to the helper. Ask the user to open ${APP_URL} and connect it (Settings → AI → Claude Code, with the pairing code the helper printed).`);
  if (!extTools)
    return errorResult("The open Figlets Studio page is too old to take calls from your Claude Code session: ask the user to reload it.");
  const callId = nextCallId++;
  return new Promise((resolve) => {
    extPending.set(callId, resolve);
    send(page, { type: "ext_call", callId, name, args });
  });
}

function endExtCalls(reason) {
  for (const resolve of extPending.values()) resolve(errorResult(reason));
  extPending.clear();
}

async function onHttp(req, res) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end(`figlets-studio-helper ${VERSION}\n`);
  }
  // Only the claude CLI talks to the MCP endpoints; a browser (any page) always sends Origin.
  const ext = url.pathname === `/ext/${extToken}`;
  if ((!ext && url.pathname !== `/mcp/${mcpSecret}`) || req.headers.origin) {
    res.writeHead(404);
    return res.end();
  }
  if (req.method === "GET") {
    res.writeHead(405, { Allow: "POST" }); // no server-initiated stream
    return res.end();
  }
  if (req.method === "DELETE") {
    res.writeHead(200);
    return res.end();
  }
  if (req.method !== "POST") {
    res.writeHead(405);
    return res.end();
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  let msg;
  try {
    msg = JSON.parse(body);
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
  }
  const batch = Array.isArray(msg);
  const replies = (await Promise.all((batch ? msg : [msg]).map((m) => handleRpc(m, ext)))).filter(Boolean);
  if (!replies.length) {
    res.writeHead(202);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(batch ? replies : replies[0]));
}

// ---- WebSocket side (the page) ----

function onConnection(ws, req) {
  let paired = false;
  const timer = setTimeout(() => !paired && ws.close(4001, "No pairing code"), 10_000);
  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!paired) {
      if (msg.type !== "hello" || !sameSecret(msg.secret)) {
        send(ws, { type: "rejected", reason: "Wrong pairing code. Check the code the helper printed." });
        return ws.close(4001, "Wrong pairing code");
      }
      paired = true;
      clearTimeout(timer);
      if (page && page !== ws) {
        cancelRun("another tab connected");
        endExtCalls("Another Figlets Studio tab connected to the helper; call status to see what is open there.");
        page.close(4002, "Another tab connected");
      }
      page = ws;
      extTools = null;
      log(`tab connected (${req.headers.origin})`);
      checkClaude().then((v) =>
        send(ws, {
          type: "welcome",
          protocol: PROTOCOL,
          version: VERSION,
          claudeVersion: v,
          claude: CLAUDE,
          useApiKey: args.useApiKey,
          extUrl: `http://127.0.0.1:${port}/ext/${extToken}`,
        }),
      );
      return;
    }
    if (ws !== page) return;
    if (msg.type === "run") startRun(ws, msg);
    else if (msg.type === "cancel") {
      if (run && run.id === msg.runId) cancelRun("stopped from the page");
    } else if (msg.type === "ext_tools") {
      if (!Array.isArray(msg.tools)) return;
      extTools = msg.tools;
      const json = JSON.stringify(extTools);
      if (json !== JSON.stringify(extCached)) {
        extCached = extTools;
        try {
          writeFileSync(EXT_TOOLS_FILE, json);
        } catch {
          /* not essential */
        }
      }
    } else if (msg.type === "ext_result") {
      const resolve = extPending.get(msg.callId);
      if (resolve) {
        extPending.delete(msg.callId);
        resolve({ content: Array.isArray(msg.content) ? msg.content : [{ type: "text", text: String(msg.content ?? "") }], isError: !!msg.isError });
      }
    } else if (msg.type === "tool_result") {
      const resolve = run?.pending.get(msg.callId);
      if (resolve) {
        run.pending.delete(msg.callId);
        resolve({ content: Array.isArray(msg.content) ? msg.content : [{ type: "text", text: String(msg.content ?? "") }], isError: !!msg.isError });
      }
    }
  });
  ws.on("close", () => {
    clearTimeout(timer);
    if (page === ws) {
      page = null;
      extTools = null;
      log("tab disconnected");
      cancelRun("tab disconnected");
      endExtCalls("The Figlets Studio tab disconnected from the helper.");
    }
  });
}

// ---- start ----

let port = 0;

function listen(p) {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) =>
      onHttp(req, res).catch((err) => {
        log(`http error: ${err?.message ?? err}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }),
    );
    server.once("error", reject);
    server.listen(p, "127.0.0.1", () => resolve(server));
  });
}

let server;
for (let p = firstPort; p <= firstPort + 10 && !server; p++) {
  try {
    server = await listen(p < firstPort + 10 ? p : 0);
  } catch (err) {
    if (err?.code !== "EADDRINUSE") throw err;
  }
}
if (!server) fail("Couldn't find a free port");
port = server.address().port;
server.requestTimeout = 0; // tool calls (npm install, builds) can take minutes

const wss = new WebSocketServer({
  server,
  maxPayload: 64 * 1024 * 1024,
  verifyClient: ({ origin }, cb) => {
    const ok = allowedOrigins.has(String(origin ?? "").replace(/\/+$/, ""));
    if (!ok) log(`refused a connection from origin ${origin ?? "(none)"}`);
    cb(ok, 403, "Origin not allowed");
  },
});
wss.on("connection", onConnection);

try {
  writeFileSync(HELPER_FILE, JSON.stringify({ port, pid: process.pid, version: VERSION }) + "\n");
} catch (err) {
  log(`couldn't write ${HELPER_FILE}: ${err?.message ?? err}`);
}

const code = `${port}${secret}`;
const v = await checkClaude();
process.stdout.write(
  `\nFiglets Studio helper ${VERSION}\n` +
    (v
      ? `Claude Code: ${v}${args.useApiKey ? "" : " (using your Claude login; ANTHROPIC_API_KEY is ignored)"}\n`
      : `Warning: could not run "${CLAUDE}". Install Claude Code and log in first.\n`) +
    `\nPairing code: ${code}\n\nOpen ${APP_URL}#pair=${code}\n` +
    `(or paste the code in Settings → AI). Keep this running while you use the dashboard builder. Ctrl+C to stop.\n\n` +
    `Optional: to work on the open dashboard from your own Claude Code sessions, install the plugin once:\n` +
    `  claude plugin marketplace add figlets/figlets-studio\n` +
    `  claude plugin install figlets-studio@figlets-studio\n\n`,
);

const shutdown = () => {
  cancelRun("helper stopping");
  try {
    // Only if it is still ours (another helper may have started since).
    if (JSON.parse(readFileSync(HELPER_FILE, "utf8")).pid === process.pid) unlinkSync(HELPER_FILE);
  } catch {
    /* gone already */
  }
  setTimeout(() => process.exit(0), 300);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
