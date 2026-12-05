// Signed-in smoke (FC10): the product works for a signed-in organization on a deployed
// environment, not only its public surfaces (prod-smoke.mjs). Prod sends sign-in codes by email
// only, so this runs as an API key of a smoke organization kept for the purpose: the key and the
// organization's public id come from the environment, never from the command line or a file.
//
//   FRUIT_SMOKE_KEY=… FRUIT_SMOKE_ORG=org_… node tooling/e2e/prod-signed.mjs --api https://fruit-core-api-edge-prod.<sub>.workers.dev
//   node tooling/e2e/prod-signed.mjs --mint     # stage only: sign in with an inline code and mint a key
//
// It uploads a generated two-page PDF, reads it back, saves a second version, comments, shares and
// revokes a link, reads the credits, asks a question, lists the MCP tools, and trashes the document,
// so the smoke organization is left as it was. Nothing here is a real document.
import { fixturePdf } from "./fixtures/pdf.mjs";

const arg = (n, f) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : f;
};
const API = arg("api", "https://fruit-core-api-edge-stage.fruitwork.workers.dev").replace(/\/$/, "");
const MINT = process.argv.includes("--mint");
const run = Date.now().toString(36);

let failed = 0;
let passed = 0;
function check(label, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
}

async function call(token, method, path, { body, headers = {}, json } = {}) {
  const h = new Headers(headers);
  if (token) h.set("authorization", `Bearer ${token}`);
  if (json !== undefined) h.set("content-type", "application/json");
  return fetch(path.startsWith("http") ? path : API + path, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : body, signal: AbortSignal.timeout(60_000) });
}
const data = async (res) => {
  try {
    return (await res.json()).data;
  } catch {
    return null;
  }
};

/** Stage only: a fresh account and organization, and a builder key for it. */
async function mint() {
  const email = `pw-e2e-signed-${run}@example.com`;
  const s = await data(await call(null, "POST", "/v1/auth/login/start", { json: { email } }));
  if (s?.delivery?.mode !== "local_debug") {
    console.error("This environment does not return login codes inline (not stage?); use FRUIT_SMOKE_KEY instead.");
    process.exit(2);
  }
  const done = await data(await call(null, "POST", "/v1/auth/login/complete", { json: { challengeId: s.challengeId, code: s.delivery.code } }));
  const org = (await data(await call(done.token, "POST", "/v1/organizations", { json: { name: "Signed smoke", slug: `signed-${run}` } }))).organization.id;
  const key = (await data(await call(done.token, "POST", `/v1/organizations/${org}/api-keys`, { json: { label: `signed-smoke-${run}`, role: "builder" } })))?.apiKey;
  return { key: key.secret, org };
}

const creds = MINT ? await mint() : { key: process.env.FRUIT_SMOKE_KEY, org: process.env.FRUIT_SMOKE_ORG };
if (!creds.key || !creds.org) {
  console.error("Set FRUIT_SMOKE_KEY and FRUIT_SMOKE_ORG (a builder key of the smoke organization), or pass --mint on stage.");
  process.exit(2);
}
const K = creds.key;
const A = `/v1/organizations/${creds.org}`;

// The drive
let res = await call(K, "GET", `${A}/quota`);
check("the key reads its organization's quota", res.status === 200, `status ${res.status}`);
res = await call(K, "POST", `${A}/documents?name=${encodeURIComponent(`Signed smoke ${run}.pdf`)}`, { body: fixturePdf(2, `signed ${run}`), headers: { "content-type": "application/pdf", "x-fruit-core-page-count": "2" } });
const doc = (await data(res))?.document;
check("upload a generated PDF", res.status === 201 && Boolean(doc?.id), `status ${res.status}`);
if (!doc?.id) {
  console.log(`\n${passed} passed, ${failed} failed against ${API}`);
  process.exit(1);
}
const D = `${A}/documents/${doc.id}`;
res = await call(K, "GET", `${D}/content`);
const head = new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).subarray(0, 5));
check("read it back", res.status === 200 && head === "%PDF-", `status ${res.status}`);
res = await call(K, "POST", `${D}/versions`, { body: fixturePdf(3, `signed v2 ${run}`), headers: { "content-type": "application/pdf", "x-fruit-core-base-version": "1", "x-fruit-core-page-count": "3" } });
check("save a second version", res.status === 201 || res.status === 200, `status ${res.status}`);
const versions = (await data(await call(K, "GET", `${D}/versions`)))?.versions ?? [];
check("both versions are kept", versions.length === 2, `${versions.length} versions`);

// Review and sharing
res = await call(K, "POST", `${D}/threads`, { json: { anchor: { page: 1, rect: [72, 700, 200, 20], quote: null }, body: "Signed smoke comment" } });
check("comment on a page", res.status === 201, `status ${res.status}`);
res = await call(K, "POST", `${D}/links`, { json: { role: "viewer", allowDownload: false } });
const share = await data(res);
check("create a share link", res.status === 201 && Boolean(share?.token), `status ${res.status}`);
if (share?.token) {
  check("the link opens with no account", (await call(null, "GET", `/v1/l/${share.token}`)).status === 200);
  check("revoke the link", (await call(K, "DELETE", `${D}/links/${share.link.id}`)).status === 204);
  check("a revoked link is 404", (await call(null, "GET", `/v1/l/${share.token}`)).status === 404);
}

// Credits and AI
const credits = await data(await call(K, "GET", `${A}/credits`));
check("read the credits balance", typeof credits?.balance === "number", JSON.stringify(credits ?? {}).slice(0, 120));
res = await call(K, "POST", `${A}/ask`, { json: { question: "What does page 1 say?", documentIds: [doc.id] } });
check("ask a question about it (answered, or refused for quota or credits with a clear code)", res.status === 200 || res.status === 402 || res.status === 429, `status ${res.status}`);

// MCP
const init = await call(K, "POST", "/mcp", { json: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "signed-smoke", version: "1" } } }, headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" } });
const session = init.headers.get("mcp-session-id");
check("MCP initialize with the key", init.status === 200 && Boolean(session), `status ${init.status}`);
const list = await call(K, "POST", "/mcp", { json: { jsonrpc: "2.0", id: 2, method: "tools/list" }, headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", "mcp-session-id": session ?? "" } });
const tools = (await list.json().catch(() => null))?.result?.tools ?? [];
check("MCP lists the drive tools", tools.some((t) => t.name === "drive_search"), `${tools.length} tools`);

// Leave the organization as it was.
res = await call(K, "DELETE", D);
check("trash the document", res.status === 200 || res.status === 204, `status ${res.status}`);

console.log(`\n${passed} passed, ${failed} failed against ${API}`);
process.exit(failed ? 1 : 0);
