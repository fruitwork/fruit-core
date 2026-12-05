#!/usr/bin/env node
// Credits, end to end on stage (FC8).
//
//   node tooling/e2e/credits-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// The sample app prices its jobs (tooling/e2e/fixtures/sample-app.json: job 2, inputPage 1,
// copies 3); apps-stage.mjs registers it with those prices. A new org opens with its plan's
// monthly grant; each job holds its price, is charged it when it succeeds and gets it back when
// it fails; usage adds up by app and member; another org's member reads nothing (404).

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
  const res = await call(token, "POST", `${base}/documents?name=${encodeURIComponent(name)}`, { body: fixturePdf(`${name} ${run}`), headers: { "content-type": "application/pdf", "x-fruit-core-page-count": "1" } });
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

// ── A new org's balance ─────────────────────────────────────
const cara = await signIn(`fc8-e2e-a-${run}@example.com`);
const dev = await signIn(`fc8-e2e-b-${run}@example.com`);
const A = `/v1/organizations/${await orgOf(cara, "CreditsA")}`;
const credits = async () => (await read(await call(cara, "GET", `${A}/credits`)))?.data;
const start = await credits();
check("a new org opens with its plan's monthly grant", Number.isInteger(start?.balance) && start.balance > 0 && start.balance === start.grant?.amount, JSON.stringify(start));
check("…for this month, with nothing held", start.grant.period === new Date().toISOString().slice(0, 7) && start.reserved === 0, JSON.stringify(start));
check("…recorded as a grant", start.recent?.[0]?.kind === "grant" && start.recent[0].amount === start.balance, JSON.stringify(start.recent));
const doc = await upload(cara, A, `Credits ${run}.pdf`);

// ── Jobs spend it ───────────────────────────────────────────
const echo = await runJob(cara, A, { operation: "echo", documentIds: [doc.id] });
check("echo succeeds", echo.job?.status === "succeeded", JSON.stringify(echo.job?.error ?? echo.body ?? null));
const afterEcho = await credits();
check("…and costs 3 (2 a job, 1 a page)", afterEcho.balance === start.balance - 3 && afterEcho.reserved === 0, `${start.balance} → ${afterEcho.balance}`);
check("…held, then settled, in the ledger", afterEcho.recent.slice(0, 2).map((e) => e.kind).join() === "settle,reserve" && afterEcho.recent[1].amount === -3, JSON.stringify(afterEcho.recent.slice(0, 2)));

// A fresh upload: echo's version 2 of `doc` has no stored page count, so it would cost 1 less.
const fresh = await upload(cara, A, `Credits copies ${run}.pdf`);
const copies = await runJob(cara, A, { operation: "copies", documentIds: [fresh.id] });
check("copies succeeds", copies.job?.status === "succeeded", JSON.stringify(copies.job?.error ?? copies.body ?? null));
const afterCopies = await credits();
check("…and costs 6 (3 more for copies)", afterCopies.balance === start.balance - 9, `${start.balance} → ${afterCopies.balance}; ${JSON.stringify(afterCopies.recent.slice(0, 3))}`);

const fail = await runJob(cara, A, { operation: "fail", documentIds: [doc.id] });
check("fail ends failed", fail.job?.status === "failed", JSON.stringify(fail.job ?? fail.body ?? null));
const afterFail = await credits();
check("…and costs nothing: its hold came back", afterFail.balance === start.balance - 9 && afterFail.recent[0].kind === "release" && afterFail.recent[1]?.kind === "reserve" && afterFail.recent[0].amount === -afterFail.recent[1].amount, JSON.stringify(afterFail.recent.slice(0, 2)));

// ── Usage ───────────────────────────────────────────────────
const usage = (await read(await call(cara, "GET", `${A}/credits/usage`)))?.data;
check("usage this month: 9 credits over 2 jobs", usage?.total === 9 && usage.byApp?.length === 1 && usage.byApp[0].appId === "sample" && usage.byApp[0].jobs === 2, JSON.stringify(usage));
check("…by member, for the org's owner", usage.byMember?.length === 1 && usage.byMember[0].credits === 9 && /^usr_/.test(usage.byMember[0].actor), JSON.stringify(usage.byMember));
const past = (await read(await call(cara, "GET", `${A}/credits/usage?period=2020-01`)))?.data;
check("another month is empty", past?.total === 0 && past.byApp.length === 0, JSON.stringify(past));
check("a bad period is refused (400)", (await call(cara, "GET", `${A}/credits/usage?period=2020-13`)).status === 400);

// ── Isolation ───────────────────────────────────────────────
check("another org's member cannot read the balance (404)", (await call(dev, "GET", `${A}/credits`)).status === 404);
check("…nor its usage (404)", (await call(dev, "GET", `${A}/credits/usage`)).status === 404);
check("signed out is refused (401)", (await call(null, "GET", `${A}/credits`)).status === 401);

console.log(`\n${passed} checks passed against ${API}`);
