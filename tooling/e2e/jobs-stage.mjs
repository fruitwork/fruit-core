#!/usr/bin/env node
// Generic jobs, end to end on stage (FC4).
//
//   node tooling/e2e/jobs-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// Runs the sample app's operations (tooling/e2e/fixtures/sample-app.json) through api-edge →
// jobs-worker → RUNNER_SAMPLE (apps/stub-runner-worker). apps-stage.mjs registers the sample
// first; this suite only reads the registry. Login codes come back inline on stage only.
//
// Checks: the sample shows as available (its runner is bound); echo saves a new version; copies
// makes new documents; stats returns files that download; fail ends with the runner's code; an
// unknown operation or app is refused (422); an org that turned the sample off gets 404, as does
// another org's member.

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

/** Creates a job and waits for it to end (the runner starts it at once). */
async function runJob(token, base, body) {
  const res = await call(token, "POST", `${base}/jobs`, { json: { app: "sample", ...body } });
  const created = await read(res);
  if (res.status !== 202) return { status: res.status, body: created };
  let job = created.data.job;
  const until = Date.now() + 90_000;
  while (job.status === "queued" || job.status === "running") {
    if (Date.now() > until) check(`${body.operation} ends within 90 s`, false, job.status);
    await new Promise((r) => setTimeout(r, 1500));
    job = (await read(await call(token, "GET", `${base}/jobs/${job.id}`)))?.data?.job ?? job;
  }
  return { status: 202, job };
}

// ── The registry ────────────────────────────────────────────
const listed = ((await read(await call(null, "GET", "/v1/apps")))?.data?.apps ?? []).find((a) => a.id === "sample");
check("the sample is registered (apps-stage.mjs registers it)", Boolean(listed), "not in GET /v1/apps");
check("the sample is available: jobs-worker binds its runner", listed.status === "available", `${listed.status} ${listed.reason ?? ""}`);
check("its jobs catalog is published", (listed.jobs ?? []).map((o) => o.name).sort().join() === "copies,echo,fail,stats,tool", JSON.stringify(listed.jobs ?? null));

const ana = await signIn(`fc4-e2e-a-${run}@example.com`);
const ben = await signIn(`fc4-e2e-b-${run}@example.com`);
const A = `/v1/organizations/${await orgOf(ana, "JobsA")}`;
const B = `/v1/organizations/${await orgOf(ben, "JobsB")}`;
const doc = await upload(ana, A, `Jobs ${run}.pdf`);
const other = await upload(ana, A, `Jobs second ${run}.pdf`);

// ── Operations ──────────────────────────────────────────────
const echo = await runJob(ana, A, { operation: "echo", documentIds: [doc.id] });
check("echo succeeds", echo.job?.status === "succeeded", JSON.stringify(echo.job?.error ?? echo.body ?? null));
check("…as version 2 of the document", echo.job.result?.documents?.[0]?.id === doc.id && echo.job.result.documents[0].version === 2, JSON.stringify(echo.job.result));
const versions = (await read(await call(ana, "GET", `${A}/documents/${doc.id}/versions`)))?.data?.versions ?? [];
check("the drive lists two versions", versions.length === 2, `${versions.length}`);

const copies = await runJob(ana, A, { operation: "copies", documentIds: [doc.id, other.id] });
check("copies succeeds", copies.job?.status === "succeeded", JSON.stringify(copies.job?.error ?? copies.body ?? null));
const made = copies.job.result?.documents ?? [];
check("…with two new documents", made.length === 2 && made.every((d) => d.id !== doc.id && d.id !== other.id && d.version === 1), JSON.stringify(made));
const named = (await read(await call(ana, "GET", `${A}/documents/${made[0].id}`)))?.data?.document;
check("…named after the first input and the operation", typeof named?.name === "string" && named.name.includes("(copies"), named?.name);

const stats = await runJob(ana, A, { operation: "stats", documentIds: [doc.id, other.id] });
check("stats succeeds", stats.job?.status === "succeeded", JSON.stringify(stats.job?.error ?? stats.body ?? null));
check("…with stats.json and text.json", (stats.job.result?.files ?? []).map((f) => f.name).sort().join() === "stats.json,text.json", JSON.stringify(stats.job.result));
const file = await call(ana, "GET", `${A}/jobs/${stats.job.id}/files/stats.json`);
const statsJson = await read(file);
check("stats.json downloads as an attachment", file.status === 200 && /attachment/.test(file.headers.get("content-disposition") ?? ""), `status ${file.status}`);
check("…describing both inputs and the org's warm instance", statsJson?.inputs?.length === 2 && /^org:/.test(statsJson.instance ?? ""), JSON.stringify(statsJson).slice(0, 200));
check("another org cannot download it (404)", (await call(ben, "GET", `${A}/jobs/${stats.job.id}/files/stats.json`)).status === 404);

const fail = await runJob(ana, A, { operation: "fail", documentIds: [doc.id] });
check("fail ends failed with the runner's code", fail.job?.status === "failed" && fail.job.error?.code === "stub_refused", JSON.stringify(fail.job?.error ?? fail.body ?? null));

// ── Refusals ────────────────────────────────────────────────
const unknownOp = await runJob(ana, A, { operation: "nope", documentIds: [doc.id] });
check("an unknown operation is refused (422)", unknownOp.status === 422, `status ${unknownOp.status}`);
const unknownApp = await call(ana, "POST", `${A}/jobs`, { json: { app: "no-such-app", operation: "echo", documentIds: [doc.id] } });
check("an unknown app is refused (422)", unknownApp.status === 422, `status ${unknownApp.status}`);
const tooMany = await runJob(ana, A, { operation: "echo", documentIds: [doc.id, other.id] });
check("too many inputs is refused (422)", tooMany.status === 422, `status ${tooMany.status}`);
const foreign = await call(ben, "POST", `${B}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [doc.id] } });
check("another org's document is not found (404)", foreign.status === 404, `status ${foreign.status}`);
check("another org's member cannot read a job (404)", (await call(ben, "GET", `${A}/jobs/${echo.job.id}`)).status === 404);

const off = await call(ana, "PATCH", `${A}/apps/sample`, { json: { enabled: false } });
check("the org turns the sample off", off.status === 200, `status ${off.status}`);
const disabled = await call(ana, "POST", `${A}/jobs`, { json: { app: "sample", operation: "echo", documentIds: [doc.id] } });
check("…and its jobs are not found (404)", disabled.status === 404, `status ${disabled.status}`);
check("the org turns it back on", (await call(ana, "PATCH", `${A}/apps/sample`, { json: { enabled: true } })).status === 200);

console.log(`\n${passed} checks passed against ${API}`);
