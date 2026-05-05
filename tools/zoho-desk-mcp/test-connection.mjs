#!/usr/bin/env node
// Smoke test: spawn index.mjs as a stdio MCP server, send MCP protocol messages,
// and print tool list + a real tool call result.
//
// Reads the same env vars the server does (inherited from the parent shell).

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [join(__dirname, "index.mjs")], {
  stdio: ["pipe", "pipe", "inherit"],
  env: process.env,
});

let buf = "";
const pending = new Map();
let nextId = 1;

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id != null && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    } catch (e) {
      console.error("bad stdout line:", line);
    }
  }
});

function send(method, params) {
  const id = nextId++;
  const msg = { jsonrpc: "2.0", id, method, params };
  child.stdin.write(JSON.stringify(msg) + "\n");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

try {
  const init = await send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "test-connection", version: "0.0.1" },
  });
  console.log("[initialize] server:", init.serverInfo);
  notify("notifications/initialized", {});

  const toolsList = await send("tools/list", {});
  console.log(`[tools/list] ${toolsList.tools.length} tools registered:`);
  for (const t of toolsList.tools) console.log(`  - ${t.name}`);

  console.log("\n[tools/call] zoho_desk_list_departments");
  const deps = await send("tools/call", { name: "zoho_desk_list_departments", arguments: {} });
  const depsJson = JSON.parse(deps.content[0].text);
  const depArr = depsJson.data || [];
  console.log(`  ${depArr.length} departments:`);
  for (const d of depArr) console.log(`    ${d.id}\t${d.name}`);

  console.log("\n[tools/call] zoho_desk_list_tickets { limit: 3 }");
  const tix = await send("tools/call", { name: "zoho_desk_list_tickets", arguments: { limit: 3 } });
  const tixJson = JSON.parse(tix.content[0].text);
  const tixArr = tixJson.data || [];
  console.log(`  ${tixArr.length} tickets (latest 3):`);
  for (const t of tixArr) console.log(`    ${t.ticketNumber ?? t.id}\t[${t.status ?? "?"}]\t${(t.subject ?? "").slice(0, 60)}`);

  console.log("\nOK: MCP server end-to-end smoke test passed.");
  child.kill();
  process.exit(0);
} catch (err) {
  console.error("FAIL:", err.message);
  child.kill();
  process.exit(1);
}
