#!/usr/bin/env node
// The live-session relay, end to end on stage (FC7).
//
//   node tooling/e2e/session-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// A scripted "tab" (this script's own WebSocket, standing in for an app's editor) joins a
// document's DocRoom with a ticket and registers the sample app's tools (apps-stage.mjs registers
// the sample with the cloud and session executors). The person's MCP client (OAuth, as a person)
// runs a tool with target "session": the call reaches the tab, the tab's answer comes back. Then:
// auto prefers the tab; an API key's principal (not this person) never reaches it; bad arguments
// never reach it; the tab's refusal is the answer; and with the tab closed, auto runs in the cloud
// and session asks to open the document. Generated PDFs only; tokens are never printed.
import { createHash, randomBytes } from "node:crypto";

const arg = (n, f) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : f;
};
const API = arg("api", "https://fruit-core-api-edge-stage.fruitwork.workers.dev").replace(/\/$/, "");
const run = Date.now().toString(36);
let passed = 0;
function check(label, ok, detail = "") {
  if (!ok) {
    console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${label}`);
}

function fixturePdf(pages, tag) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 20 Tf 72 700 Td (Generated ${tag} page ${i + 1}. Nothing here is a real document.) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = "%PDF-1.7\n";
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

async function call(token, method, path, { body, headers = {}, json } = {}) {
  const h = new Headers(headers);
  if (token) h.set("authorization", `Bearer ${token}`);
  if (json !== undefined) {
    h.set("content-type", "application/json");
    body = JSON.stringify(json);
  }
  return fetch(API + path, { method, headers: h, body, redirect: "manual" });
}
const data = async (res) => (await res.json()).data;

async function signIn(who) {
  const email = `pw-mcp-${who}-${run}@example.com`;
  const s = await data(await call(null, "POST", "/v1/auth/login/start", { json: { email } }));
  if (s?.delivery?.mode !== "local_debug") {
    console.error("This environment does not return login codes inline (not stage?); stopping.");
    process.exit(2);
  }
  const done = await data(await call(null, "POST", "/v1/auth/login/complete", { json: { challengeId: s.challengeId, code: s.delivery.code } }));
  const orgId = (await data(await call(done.token, "POST", "/v1/organizations", { json: { name: `Mcp${who}`, slug: `mcp-${who}-${run}` } }))).organization.id;
  check(`sign in ${who} with an org`, Boolean(done.token && orgId));
  return { token: done.token, email, orgId };
}

let rpcId = 0;
async function mcp(bearer, method, params, headers = {}) {
  const res = await call(bearer, "POST", "/mcp", { json: { jsonrpc: "2.0", id: ++rpcId, method, ...(params ? { params } : {}) }, headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...headers } });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, headers: res.headers, body };
}
const tool = async (bearer, name, args = {}) => (await mcp(bearer, "tools/call", { name, arguments: args })).body?.result;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const owner = await signIn("session");
const A = `/v1/organizations/${owner.orgId}`;
const doc = (await data(await call(owner.token, "POST", `${A}/documents?name=${encodeURIComponent(`Session ${run}.pdf`)}`, { body: fixturePdf(1, "session"), headers: { "content-type": "application/pdf", "x-fruit-core-page-count": "1" } }))).document;
check("upload a generated PDF", Boolean(doc?.id));

const sample = ((await data(await call(null, "GET", "/v1/apps")))?.apps ?? []).find((a) => a.id === "sample");
check("the sample is available", sample?.status === "available", JSON.stringify(sample?.status));

// ── The person's MCP client (OAuth) ─────────────────────────
const form = (o) => ({ body: new URLSearchParams(o).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
const redirect = "http://localhost:8976/callback";
const client = await (await call(null, "POST", "/oauth/register", { json: { client_name: "session-stage client", redirect_uris: [redirect] } })).json();
const verifier = randomBytes(32).toString("base64url");
const params = { response_type: "code", client_id: client.client_id, redirect_uri: redirect, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s", scope: "fruit-core", resource: `${API}/mcp` };
const back = new URL((await data(await call(owner.token, "POST", "/v1/mcp/oauth/approve", { json: { params, orgId: owner.orgId } }))).redirectTo);
const tokens = await (await call(null, "POST", "/oauth/token", form({ grant_type: "authorization_code", code: back.searchParams.get("code"), redirect_uri: redirect, client_id: client.client_id, code_verifier: verifier }))).json();
check("the person's MCP client has an access token", /^pwo_at_/.test(tokens.access_token ?? ""));
const person = tokens.access_token;
await mcp(person, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "session-stage", version: "1" } });

const listed = (await tool(person, "tool_search", { app: "sample" }))?.structuredContent?.tools ?? [];
check("tool_search shows the sample's tools in the cloud and in a session", listed.length === 2 && listed.every((t) => JSON.stringify(t.executors) === JSON.stringify(["cloud", "session"])), JSON.stringify(listed));

// ── The tab ─────────────────────────────────────────────────
async function openTab(reply) {
  const t = await data(await call(owner.token, "POST", `${A}/documents/${doc.id}/room/ticket`));
  const ws = new WebSocket(`${API.replace(/^http/, "ws")}${A}/documents/${doc.id}/room?ticket=${encodeURIComponent(t.ticket)}`);
  const calls = [];
  const seen = [];
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("the room's WebSocket did not open")), { once: true });
  });
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data));
    seen.push(m.type);
    if (m.type !== "session.call") return;
    calls.push(m);
    ws.send(JSON.stringify({ type: "session.result", callId: m.callId, ...reply(m) }));
  });
  ws.send(JSON.stringify({ type: "session.register", app: "sample", tools: ["sample_stamp", "sample_byte_count"] }));
  for (let i = 0; i < 50 && !seen.includes("session.registered"); i++) await sleep(100);
  return { ws, calls, seen };
}

let answer = (m) => ({ ok: true, result: m.tool === "sample_stamp" ? { applied: `stamp: ${m.args.text}`, undo: true } : { bytes: 1234, lines: 9 } });
const tab = await openTab((m) => answer(m));
check("the tab joins the room and registers the sample's tools", tab.seen.includes("hello") && tab.seen.includes("session.registered"), tab.seen.join(","));

const stamped = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_stamp", arguments: { text: "from the agent" }, target: "session" }))?.structuredContent;
check("target session runs it in the tab, and the tab's answer comes back", stamped?.executor === "session" && stamped?.result?.applied === "stamp: from the agent" && stamped?.result?.undo === true, JSON.stringify(stamped));
check("the tab got the call with its arguments", tab.calls.length === 1 && tab.calls[0].tool === "sample_stamp" && tab.calls[0].args.text === "from the agent");
const auto = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_byte_count" }))?.structuredContent;
check("auto prefers the open tab", auto?.executor === "session" && auto?.result?.bytes === 1234, JSON.stringify(auto));
const bad = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_stamp", arguments: { text: "" }, target: "session" }))?.structuredContent;
check("arguments that do not fit the schema never reach the tab", bad?.error?.code === "invalid_arguments" && tab.calls.length === 2, JSON.stringify(bad));
answer = () => ({ ok: false, error: { code: "declined", message: "The person said no" } });
const declined = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_stamp", arguments: { text: "again" } }))?.structuredContent;
check("the tab's refusal is the answer (auto does not retry in the cloud)", declined?.error?.code === "declined", JSON.stringify(declined));

// Another principal in the same org (an API key) never reaches this person's tab.
const key = (await data(await call(owner.token, "POST", `${A}/api-keys`, { json: { label: `session-stage-${run}`, role: "builder" } })))?.apiKey;
const keyCall = (await tool(key.secret, "tool_call", { documentId: doc.id, name: "sample_byte_count" }))?.structuredContent;
check("an API key's call runs in the cloud, never in the person's tab", keyCall?.executor === "cloud" && tab.calls.length === 3, JSON.stringify(keyCall).slice(0, 200));

// ── No tab ──────────────────────────────────────────────────
tab.ws.close();
await sleep(1500);
const cloud = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_byte_count" }))?.structuredContent;
check("with no tab open, auto runs in the cloud", cloud?.executor === "cloud" && cloud?.job?.status === "succeeded" && typeof cloud?.result?.bytes === "number", JSON.stringify(cloud).slice(0, 300));
const needTab = (await tool(person, "tool_call", { documentId: doc.id, name: "sample_byte_count", target: "session" }))?.structuredContent;
check("target session asks to open the document", needTab?.error?.code === "session_required", JSON.stringify(needTab));

await call(owner.token, "DELETE", `${A}/api-keys/${key.id}`);
console.log(`\n${passed} checks passed`);
