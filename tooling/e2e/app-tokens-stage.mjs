#!/usr/bin/env node
// App tokens (`fwa_`), end to end on stage (FC6).
//
//   node tooling/e2e/app-tokens-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// One sign-in; the console's Open mints an app token for an app's tab (POST /v1/auth/app-tokens)
// and the tab works with it alone: no second sign-in. apps-stage.mjs registers the sample app;
// fruit-pdf registers pdf. Login codes come back inline on stage only.
//
// Checks (Pagewell's editor-token scope tests, ported): a token reaches its own document; it gets
// 404 on another document, another org, the org's members and minting; a job naming another app
// is a 404 that never runs; an unregistered app mints nothing; a token with no document lists and
// creates documents but opens none; the pre-FC6 route still mints; a renewed token's predecessor
// stops after its grace minute (expired); every token dies when its session signs out.

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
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

async function call(token, method, path, { body, headers = {}, json } = {}) {
  const h = new Headers(headers);
  if (token) h.set("authorization", `Bearer ${token}`);
  if (json !== undefined) {
    h.set("content-type", "application/json");
    body = JSON.stringify(json);
  }
  return fetch(API + path, { method, headers: h, body });
}
const read = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

/** A small generated PDF; nothing in it is a real document. */
function fixturePdf(tag) {
  const text = `BT /F1 18 Tf 72 720 Td (Generated page. ${tag}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let out = "%PDF-1.7\n";
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

async function signIn(email) {
  const start = await call(null, "POST", "/v1/auth/login/start", { json: { email } });
  const s = (await read(start))?.data;
  if (s?.delivery?.mode !== "local_debug" || !s.delivery.code) {
    console.error("This environment does not return login codes inline (not stage?); stopping.");
    process.exit(2);
  }
  const done = await call(null, "POST", "/v1/auth/login/complete", { json: { challengeId: s.challengeId, code: s.delivery.code } });
  check(`sign in ${email.replace(/@.*/, "@…")}`, done.status === 200, `status ${done.status}`);
  return (await read(done)).data.token;
}

async function orgOf(token, name) {
  const mine = (await read(await call(token, "GET", "/v1/organizations")))?.data?.organizations ?? [];
  if (mine.length) return mine[0].id;
  const res = await call(token, "POST", "/v1/organizations", { json: { name, slug: `${name.toLowerCase()}-${run}` } });
  check(`create org ${name}`, res.status === 201 || res.status === 200, `status ${res.status}`);
  return (await read(res)).data.organization.id;
}

async function upload(token, base, name) {
  const res = await call(token, "POST", `${base}/documents?name=${encodeURIComponent(name)}`, { body: fixturePdf(`${name} ${run}`), headers: { "content-type": "application/pdf" } });
  check(`upload ${name}`, res.status === 201, `status ${res.status}`);
  return (await read(res)).data.document;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The edge caches a resolved token for at most 30 s (ACTOR_CACHE_TTL_SECONDS). */
const EDGE_CACHE_MS = 31_000;

async function mint(session, json, path = "/v1/auth/app-tokens") {
  const res = await call(session, "POST", path, { json });
  const body = await read(res);
  return { status: res.status, token: body?.data?.token, body };
}

// ── One sign-in each ────────────────────────────────────────
const ana = await signIn(`fc6-e2e-a-${run}@example.com`);
const ben = await signIn(`fc6-e2e-b-${run}@example.com`);
const anaOrg = await orgOf(ana, "Ana");
const benOrg = await orgOf(ben, "Ben");
const A = `/v1/organizations/${anaOrg}`;
const doc = await upload(ana, A, "fc6-own.pdf");
const other = await upload(ana, A, "fc6-other.pdf");

const apps = ((await read(await call(null, "GET", "/v1/apps")))?.data?.apps ?? []).map((a) => `${a.id}:${a.status}`);
check("pdf and the sample are registered and available", apps.includes("pdf:available") && apps.includes("sample:available"), apps.join(" "));

// ── Minting ─────────────────────────────────────────────────
const pdf = await mint(ana, { appId: "pdf", orgId: anaOrg, documentId: doc.id });
check("a session mints a pdf token for its document", pdf.status === 201 && /^fwa_[0-9a-f]{64}$/.test(pdf.token ?? ""), `status ${pdf.status}`);
check("an unregistered app mints nothing (404)", (await mint(ana, { appId: "no-such-app", orgId: anaOrg, documentId: doc.id })).status === 404);
check("a malformed app id is refused (400)", (await mint(ana, { appId: "PDF", orgId: anaOrg })).status === 400);
check("an app token cannot mint another (404 at the edge)", (await mint(pdf.token, { appId: "pdf", orgId: anaOrg, documentId: doc.id })).status === 404);
check("no session mints nothing (401)", (await mint(null, { appId: "pdf", orgId: anaOrg })).status === 401);
const legacy = await mint(ana, { orgId: anaOrg, documentId: doc.id }, "/v1/auth/editor-tokens");
check("the pre-FC6 route still mints (as pdf)", legacy.status === 201 && legacy.token?.startsWith("fwa_"), `status ${legacy.status}`);

// ── Scope: document, org, app ───────────────────────────────
check("it opens its own document (no second sign-in)", (await call(pdf.token, "GET", `${A}/documents/${doc.id}`)).status === 200);
check("and reads its bytes", (await call(pdf.token, "GET", `${A}/documents/${doc.id}/content`)).status === 200);
check("another document is 404", (await call(pdf.token, "GET", `${A}/documents/${other.id}`)).status === 404);
check("another org is 404", (await call(pdf.token, "GET", `/v1/organizations/${benOrg}/documents/${doc.id}`)).status === 404);
check("the org's members are 404", (await call(pdf.token, "GET", `${A}/members`)).status === 404);
check("listing the drive is 404 for a document's token", (await call(pdf.token, "GET", `${A}/documents`)).status === 404);
check("a token for another org's app is refused by the org's own permissions (404)", (await mint(ben, { appId: "pdf", orgId: anaOrg, documentId: doc.id }).then((m) => m.token ? call(m.token, "GET", `${A}/documents/${doc.id}`) : { status: 404 })).status === 404);

const sample = await mint(ana, { appId: "sample", orgId: anaOrg, documentId: doc.id });
check("a session mints a sample token for the same document", sample.status === 201, `status ${sample.status}`);
const ownJob = await call(sample.token, "POST", `${A}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [doc.id] } });
check("the sample's token runs the sample's job on its document", ownJob.status === 202, `status ${ownJob.status}`);
const otherApp = await call(sample.token, "POST", `${A}/jobs`, { json: { app: "pdf", operation: "print", documentIds: [doc.id] } });
check("a job naming another app is 404", otherApp.status === 404, `status ${otherApp.status}`);
const crossApp = await call(pdf.token, "POST", `${A}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [doc.id] } });
check("the pdf token cannot run the sample's job (404)", crossApp.status === 404, `status ${crossApp.status}`);
const otherDocJob = await call(sample.token, "POST", `${A}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [other.id] } });
check("a job on another document is 404", otherDocJob.status === 404, `status ${otherDocJob.status}`);

// ── No document: the app's org-level pages ──────────────────
const page = await mint(ana, { appId: "sample", orgId: anaOrg });
check("a session mints a sample token with no document", page.status === 201, `status ${page.status}`);
const listing = await call(page.token, "GET", `${A}/documents`);
check("it lists the drive", listing.status === 200, `status ${listing.status}`);
check("it opens no document (404)", (await call(page.token, "GET", `${A}/documents/${doc.id}`)).status === 404);
check("it runs only its own app's jobs", (await call(page.token, "POST", `${A}/jobs`, { json: { app: "pdf", operation: "print", documentIds: [doc.id] } })).status === 404);

// ── Renewal and expiry ──────────────────────────────────────
const renewed = await call(pdf.token, "POST", "/v1/auth/app-tokens/renew");
const fresh = (await read(renewed))?.data?.token;
check("a token renews itself", renewed.status === 201 && fresh?.startsWith("fwa_") && fresh !== pdf.token, `status ${renewed.status}`);
check("the renewed token keeps the scope", (await call(fresh, "GET", `${A}/documents/${doc.id}`)).status === 200);
check("the old one works for its grace minute", (await call(pdf.token, "GET", `${A}/documents/${doc.id}`)).status === 200);
await sleep(61_000 + EDGE_CACHE_MS);
check("the old one has expired after it (401)", (await call(pdf.token, "GET", `${A}/documents/${doc.id}`)).status === 401);

// ── Sign-out ────────────────────────────────────────────────
check("sign out", (await call(ana, "POST", "/v1/auth/logout")).status < 300);
await sleep(EDGE_CACHE_MS);
for (const [label, t] of [["renewed pdf", fresh], ["sample", sample.token], ["no-document", page.token], ["pre-FC6", legacy.token]]) {
  check(`the ${label} token dies with the session (401)`, (await call(t, "GET", `${A}/documents/${doc.id}`)).status === 401);
}
check("a dead token cannot renew (401)", (await call(fresh, "POST", "/v1/auth/app-tokens/renew")).status === 401);

console.log(`\n${passed} checks passed`);
