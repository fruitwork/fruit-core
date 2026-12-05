#!/usr/bin/env node
// Spaces, end to end at the API on a deployed environment (FC1; Pagewell's PW10 checks).
// Pagewell verified Spaces through the editor's visitor page (tests/editor-e2e › spaces-live),
// which moved to fruit-pdf. Core's half is the API: a space of three generated documents, a
// link, a visitor with no account who reads it and asks, answers cited only from the space's
// documents, the owner's view log, and a revoked link that stops working. Every document is
// generated; nothing here is real.
//
//   node tooling/e2e/spaces-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// Signs in with the codes stage returns inline (refuses elsewhere). Tokens stay in memory.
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

/** A one-page generated PDF carrying `text`. */
function fixturePdf(text) {
  const t = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    `<< /Length ${t.length} >>\nstream\n${t}\nendstream`,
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

async function call(token, method, path, { body, headers = {}, json } = {}) {
  const h = new Headers(headers);
  if (token) h.set("authorization", `Bearer ${token}`);
  if (json !== undefined) {
    h.set("content-type", "application/json");
    body = JSON.stringify(json);
  }
  return fetch(API + path, { method, headers: h, body });
}
const data = async (res) => (await res.json()).data;

async function signIn(email) {
  const start = await call(null, "POST", "/v1/auth/login/start", { json: { email } });
  const s = await data(start);
  if (s?.delivery?.mode !== "local_debug" || !s.delivery.code) {
    console.error("This environment does not return login codes inline (not stage?); stopping.");
    process.exit(2);
  }
  const done = await call(null, "POST", "/v1/auth/login/complete", { json: { challengeId: s.challengeId, code: s.delivery.code } });
  check(`sign in ${email.replace(/@.*/, "@…")}`, done.status === 200, `status ${done.status}`);
  return (await data(done)).token;
}

/** The user's org: the one sign-in provisioned, else a new one (one org per account without a plan). */
async function newOrg(token, name) {
  const mine = (await data(await call(token, "GET", "/v1/organizations")))?.organizations ?? [];
  if (mine.length) {
    check(`org ${name} (provisioned at sign-in)`, true);
    return mine[0].id;
  }
  const res = await call(token, "POST", "/v1/organizations", { json: { name, slug: `${name.toLowerCase()}-${run}` } });
  check(`create org ${name}`, res.status === 201 || res.status === 200, `status ${res.status}`);
  return (await data(res)).organization.id;
}


const DOCS = [
  ["Pricing.pdf", "Pricing sheet. The Pro plan costs $49 per seat per month, billed yearly. Generated test document."],
  ["Security.pdf", "Security overview. Customer data is encrypted at rest with AES-256. Generated test document."],
  ["Roadmap.pdf", "Roadmap. Single sign-on ships in the second quarter. Generated test document."],
];
const OUTSIDE = ["Internal costs.pdf", "Internal only. The Pro plan costs us $7 per seat to run. Generated test document."];

const owner = await signIn(`pw-e2e-space-${run}@example.com`);
const A = `/v1/organizations/${await newOrg(owner, "Spaces")}`;

async function upload([name, text]) {
  const res = await call(owner, "POST", `${A}/documents?name=${encodeURIComponent(name)}`, { body: fixturePdf(text), headers: { "content-type": "application/pdf", "x-fruit-core-page-count": "1" } });
  const doc = (await data(res))?.document;
  check(`upload ${name}`, res.status === 201 && Boolean(doc?.id), `status ${res.status}`);
  check(`index ${name}'s text`, (await call(owner, "PUT", `${A}/documents/${doc.id}/versions/1/text`, { json: { pages: [{ page: 1, text }] } })).status === 204);
  return doc.id;
}
const ids = [];
for (const d of DOCS) ids.push(await upload(d));
const outside = await upload(OUTSIDE);

let res = await call(owner, "POST", `${A}/spaces`, { json: { name: `Acme deal room ${run}`, assistantPrompt: "Answer briefly, for a prospective customer.", documentIds: ids } });
const space = (await data(res))?.space;
check("create a space of three documents", res.status === 201 && space?.documents?.length === 3, `status ${res.status}`);
res = await call(owner, "POST", `${A}/spaces/${space.id}/links`, { json: {} });
const link = await data(res);
check("create a link (expires by default)", (res.status === 201 || res.status === 200) && Boolean(link?.token) && Boolean(link?.link?.expiresAt ?? link?.expiresAt), JSON.stringify(link ?? {}).replace(/"token":"[^"]+"/, '"token":"…"').slice(0, 200));
const G = `/v1/spaces/${link.token}`;
const visitor = { "x-fruit-core-visitor": `vis_${run}`, "x-fruit-core-visitor-name": "Gina" };

const guest = await data(await call(null, "GET", G, { headers: visitor }));
check("a visitor with no account sees the space", guest?.name === `Acme deal room ${run}` && JSON.stringify(guest.documents.map((d) => d.name)) === JSON.stringify(DOCS.map((d) => d[0])));
check("the visitor reads a document of the space", (await call(null, "GET", `${G}/documents/${ids[1]}/content`, { headers: visitor })).status === 200);
check("…but not one outside it", (await call(null, "GET", `${G}/documents/${outside}/content`, { headers: visitor })).status === 404);

res = await call(null, "POST", `${G}/ask`, { headers: visitor, json: { question: "How much does the Pro plan cost per seat?" } });
const ans = await data(res);
check("the visitor asks and gets a cited answer", res.status === 200 && (ans?.citations?.length ?? 0) > 0, `status ${res.status}`);
check("every citation is a document of the space", ans.citations.every((c) => ids.includes(c.documentId)), JSON.stringify(ans.citations));
check("the answer comes from Pricing.pdf, not the internal costs", ans.citations.some((c) => c.documentId === ids[0]) && !/\$7\b/.test(ans.answer), ans.answer.slice(0, 200));

const views = (await data(await call(owner, "GET", `${A}/spaces/${space.id}/views`)))?.views ?? [];
const kinds = new Set(views.map((v) => v.kind));
check("the owner sees the visit (opened, viewed, asked)", kinds.has("opened") && kinds.has("viewed_document") && kinds.has("asked"), [...kinds].join(","));
check("the ask is logged with its cited pages, not the question", views.filter((v) => v.kind === "asked").every((v) => Array.isArray(v.cited) && !JSON.stringify(v).includes("How much")));
check("another account cannot read the space", (await call(await signIn(`pw-e2e-space-b-${run}@example.com`), "GET", `${A}/spaces/${space.id}`)).status === 404);

const linkId = link.link?.id ?? link.id;
check("revoke the link", (await call(owner, "DELETE", `${A}/spaces/${space.id}/links/${linkId}`)).ok);
check("a revoked link is the same 404 as an unknown one", (await call(null, "GET", G, { headers: visitor })).status === 404 && (await call(null, "GET", `/v1/spaces/${"A".repeat(32)}`)).status === 404);

console.log(`\n${passed} checks passed against ${API}`);
