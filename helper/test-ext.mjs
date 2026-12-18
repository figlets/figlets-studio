#!/usr/bin/env node
// Call the endpoint for your own Claude Code sessions directly, like `claude` would, to check the tab answers:
//   node test-ext.mjs <ext url> [tool] [json args]
// e.g. node test-ext.mjs http://127.0.0.1:51755/ext/<token> status
const [url, tool, json] = process.argv.slice(2);
if (!url) {
  console.error("Usage: node test-ext.mjs <ext url> [tool] [json args]");
  process.exit(1);
}
let id = 0;
async function rpc(method, params) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).result;
}
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test-ext", version: "0" } });
console.log("server:", init.serverInfo, "\ninstructions:", init.instructions);
const { tools } = await rpc("tools/list");
console.log(`tools (${tools.length}):`, tools.map((t) => t.name).join(", "));
if (tool) {
  const res = await rpc("tools/call", { name: tool, arguments: json ? JSON.parse(json) : {} });
  for (const c of res.content) console.log(c.type === "text" ? c.text : `[${c.type} ${c.mimeType}, ${c.data.length} base64 chars]`);
  if (res.isError) console.log("(isError)");
}
