#!/usr/bin/env node
// The figlets-studio Claude Code plugin's MCP server (stdio). It relays to the Figlets Studio helper that is
// running on this computer, whichever port it got:
//
//   claude ──stdio──▶ this ──http://127.0.0.1:<port>/ext/<token>──▶ helper ──ws──▶ Figlets Studio tab
//
// The helper records its port in ~/.figlets-studio-helper/helper.json and keeps the endpoint's token in
// ~/.figlets-studio-helper/ext-token; both are read for every request, so the helper can be started, stopped
// and restarted at any time. Without a helper, the tools still list (from the helper's cache) and each call
// says how to start it. When the list changes (the tab connected, or a newer page), Claude Code is told.
//
// No dependencies: a plugin install copies files but doesn't run npm install. Node 18+.
//
// Environment: FIGLETS_STUDIO_HELPER_DIR (default ~/.figlets-studio-helper); FIGLETS_STUDIO_EXT_URL to use
// one endpoint URL instead (e.g. a helper started with another home directory).
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const VERSION = "0.4.0";
const HELPER_COMMAND = "npx -y https://figlets.github.io/figlets-studio/helper/figlets-studio-helper.tgz";
const APP_URL = "https://figlets.github.io/figlets-studio/";
const DIR = process.env.FIGLETS_STUDIO_HELPER_DIR || join(homedir(), ".figlets-studio-helper");

const INSTRUCTIONS =
  "These tools work on Figlets Studio, open in the user's browser tab: dashboards for scientific data, each a " +
  "React + Vite app running in an in-browser sandbox, built from figlets lib1 components. Call status first. " +
  "Before changing a dashboard, call get_guide once and follow it: it explains the project, its libraries and " +
  "the data tools. The dashboard's files live in the tab's sandbox, not on this computer: use these tools for " +
  "them. The user can watch the tab: your file changes and checks appear in its chat. Use post_message for a " +
  "short note there when the user may be looking at the tab rather than at you. If a call says the user " +
  "paused outside sessions, stop and tell the user.";

const NOT_RUNNING =
  `The Figlets Studio helper isn't running on this computer. Ask the user to start it in a terminal (${HELPER_COMMAND}) ` +
  `and to connect the Figlets Studio tab (${APP_URL}) with the pairing link or code it prints, then try again.`;

const FALLBACK_TOOLS = [
  { name: "status", description: "Whether the Figlets Studio tab is connected, and what is open there.", inputSchema: { type: "object", properties: {} } },
];

const log = (msg) => process.stderr.write(`[figlets-studio-mcp] ${msg}\n`);

function endpoint() {
  if (process.env.FIGLETS_STUDIO_EXT_URL) return process.env.FIGLETS_STUDIO_EXT_URL;
  try {
    const { port } = JSON.parse(readFileSync(join(DIR, "helper.json"), "utf8"));
    const token = readFileSync(join(DIR, "ext-token"), "utf8").trim();
    if (Number.isInteger(port) && token) return `http://127.0.0.1:${port}/ext/${token}`;
  } catch {
    /* no helper has run, or it stopped */
  }
  return null;
}

class Unreachable extends Error {}

/** One JSON-RPC request to the helper. No timeout: a call can take minutes (installs, builds, bakes). */
function post(body) {
  const url = endpoint();
  if (!url) return Promise.reject(new Unreachable("no helper"));
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = request(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "content-length": data.length } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (text += c));
      res.on("end", () => {
        if (res.statusCode === 202) return resolve(null);
        if (res.statusCode === 404) return reject(new Unreachable("the helper doesn't know this endpoint (an old helper, or another helper directory)"));
        if (res.statusCode !== 200) return reject(new Error(`the helper answered HTTP ${res.statusCode}`));
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(new Error("the helper sent something that isn't JSON"));
        }
      });
    });
    req.on("error", (err) => reject(err.code === "ECONNREFUSED" ? new Unreachable("not running") : err));
    req.end(data);
  });
}

function cachedTools() {
  try {
    const t = JSON.parse(readFileSync(join(DIR, "ext-tools.json"), "utf8"));
    if (Array.isArray(t) && t.length) return t;
  } catch {
    /* none yet */
  }
  return FALLBACK_TOOLS;
}

let served = null; // the tool list Claude Code last got (JSON), to notice changes

async function currentTools() {
  try {
    const res = await post({ jsonrpc: "2.0", id: "tools", method: "tools/list" });
    if (Array.isArray(res?.result?.tools)) return res.result.tools;
  } catch {
    /* fall back to the cache */
  }
  return cachedTools();
}

const write = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  const reply = (result) => isRequest && write({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "figlets-studio", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return reply({});
    case "tools/list": {
      const tools = await currentTools();
      served = JSON.stringify(tools);
      return reply({ tools });
    }
    case "tools/call":
      try {
        const res = await post({ jsonrpc: "2.0", id, method, params });
        if (res?.error) return isRequest && write({ jsonrpc: "2.0", id, error: res.error });
        return reply(res?.result ?? { content: [{ type: "text", text: "Error: no answer from the helper." }], isError: true });
      } catch (err) {
        const text = err instanceof Unreachable ? `${NOT_RUNNING} (${err.message})` : `Error: couldn't reach the Figlets Studio helper: ${err?.message ?? err}`;
        return reply({ content: [{ type: "text", text }], isError: true });
      }
    default:
      if (isRequest) write({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  for (const m of Array.isArray(msg) ? msg : [msg])
    handle(m).catch((err) => {
      log(`error: ${err?.message ?? err}`);
      if (m.id != null) write({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: String(err?.message ?? err) } });
    });
});
process.stdin.on("end", () => process.exit(0));

// Tell Claude Code when the tools change: the tab connects (the full list replaces the one-tool fallback) or
// a newer page offers different ones. Checked against the local helper only, every 15 s.
setInterval(async () => {
  if (served === null) return;
  const now = JSON.stringify(await currentTools());
  if (now !== served) {
    served = now;
    write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  }
}, 15_000).unref();
