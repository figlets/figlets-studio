#!/usr/bin/env node
// Try the helper without the web page: starts it with a fixed code, connects like the page would, runs one
// agent turn with a toy tool, and prints the events.   node test-client.mjs ["prompt"] [model]
import { spawn } from "node:child_process";
import WebSocket from "ws";

const prompt = process.argv[2] ?? "Call the add tool with a=2 and b=3, then tell me the result in one short sentence.";
const model = process.argv[3] ?? "haiku";
const helper = spawn(process.execPath, ["figlets-studio-helper.mjs", "--port", "51790", "--token", "devtest123"], {
  cwd: new URL(".", import.meta.url).pathname,
  stdio: ["ignore", "inherit", "inherit"],
});
await new Promise((r) => setTimeout(r, 1500));
const ws = new WebSocket("ws://127.0.0.1:51790", { origin: "http://localhost:5337" });
const done = (code) => { ws.close(); helper.kill(); process.exit(code); };
ws.on("open", () => ws.send(JSON.stringify({ type: "hello", secret: "devtest123" })));
ws.on("message", (data) => {
  const m = JSON.parse(String(data));
  if (m.type === "welcome") {
    console.log("welcome", m);
    ws.send(JSON.stringify({
      type: "run", runId: "r1", prompt, model, systemPrompt: "You are a test agent. Be brief.",
      tools: [{ name: "add", description: "Add two numbers", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] } }],
    }));
  } else if (m.type === "event") {
    const e = m.event;
    if (e.type === "stream_event") {
      if (e.event?.delta?.type === "text_delta") process.stdout.write(e.event.delta.text);
      else console.log("\n[stream]", e.event.type, e.event.message?.id ?? "", e.event.content_block?.type ?? "");
    } else console.log("\n[event]", JSON.stringify(e).slice(0, 600));
  } else if (m.type === "tool_call") {
    console.log("\n[tool_call]", m);
    ws.send(JSON.stringify({ type: "tool_result", callId: m.callId, content: [{ type: "text", text: String(m.args.a + m.args.b) }] }));
  } else {
    console.log("\n[msg]", JSON.stringify(m).slice(0, 2000));
    if (m.type === "exit" || m.type === "run_error") done(0);
  }
});
setTimeout(() => { console.log("timeout"); done(1); }, 120_000);
