#!/usr/bin/env node
// The app registry, end to end on stage (FC3).
//
//   node tooling/e2e/apps-stage.mjs [--api https://fruit-core-api-edge-stage.<sub>.workers.dev]
//
// Registration needs a deploy identity: a GitHub Actions OIDC token for fruitwork/fruit-core on
// main with audience fruit-core-stage (APP_DEPLOYERS lets that repository register "sample").
// The token comes from FRUIT_DEPLOY_TOKEN, or is requested from the Actions runtime when the job
// has `id-token: write` (.github/workflows/apps-stage.yml). Without one, the registration checks
// are skipped and only the refusals and the reads run. Tokens are never printed.
//
// Checks: an invalid manifest is refused (422, every error, nothing stored); a token for the
// wrong app is refused (403); the sample registers and shows in GET /v1/apps (the launcher's and
// Open with's source) with its editor and pages for stage; per-org enablement is on by default,
// an org admin turns it off and on, and another org cannot touch it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const API = arg("api", "https://fruit-core-api-edge-stage.fruitwork.workers.dev").replace(/\/$/, "");
const ENV = /-stage\./.test(API) ? "stage" : /-prod\./.test(API) ? "prod" : "stage";
const run = Date.now().toString(36);
const sample = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/sample-app.json", import.meta.url)), "utf8"));
const sampleTools = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/sample-tools.json", import.meta.url)), "utf8"));

let passed = 0;
function check(label, ok, detail = "") {
  if (!ok) {
    console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${label}`);
}

async function call(token, method, path, { json } = {}) {
  const h = new Headers();
  if (token) h.set("authorization", `Bearer ${token}`);
  let body;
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

async function deployToken() {
  if (process.env.FRUIT_DEPLOY_TOKEN) return process.env.FRUIT_DEPLOY_TOKEN;
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) return null;
  const res = await fetch(`${url}&audience=fruit-core-${ENV}`, { headers: { authorization: `Bearer ${bearer}` } });
  if (!res.ok) throw new Error(`OIDC token request failed: ${res.status}`);
  return (await res.json()).value;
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

// ── Reads are public ────────────────────────────────────────
const list0 = await call(null, "GET", "/v1/apps");
check("GET /v1/apps needs no session", list0.status === 200, `status ${list0.status}`);
const before = ((await read(list0))?.data?.apps ?? []).find((a) => a.id === "sample") ?? null;

// ── Refusals ────────────────────────────────────────────────
const noToken = await call(null, "PUT", "/v1/admin/apps/sample/manifest", { json: sample });
check("registration without a deploy identity is refused (401)", noToken.status === 401, `status ${noToken.status}`);
const junk = await call("not.a.token", "PUT", "/v1/admin/apps/sample/manifest", { json: sample });
check("registration with a junk token is refused (401)", junk.status === 401, `status ${junk.status}`);

const token = await deployToken();
if (!token) {
  console.log("– no deploy identity here (FRUIT_DEPLOY_TOKEN or GitHub Actions OIDC): registration checks skipped");
} else {
  const invalid = { ...sample, name: "", fruit: { icon: "🍐", color: "green" }, routes: { pages: [] } };
  const bad = await call(token, "PUT", "/v1/admin/apps/sample/manifest", { json: invalid });
  const badBody = await read(bad);
  const paths = (badBody?.error?.details?.manifest ?? []).map((e) => e.path).sort();
  check("an invalid manifest is refused (422) with every error", bad.status === 422 && JSON.stringify(paths) === JSON.stringify(["fruit.color", "name", "routes.editor"]), `status ${bad.status} ${JSON.stringify(paths)}`);
  const afterBad = ((await read(await call(null, "GET", "/v1/apps")))?.data?.apps ?? []).find((a) => a.id === "sample") ?? null;
  check("the refused manifest was not stored", JSON.stringify(afterBad?.manifestHash ?? null) === JSON.stringify(before?.manifestHash ?? null));

  const wrongApp = await call(token, "PUT", "/v1/admin/apps/pdf/manifest", { json: { ...sample, id: "pdf" } });
  check("fruit-core's identity cannot register another app (403)", wrongApp.status === 403, `status ${wrongApp.status}`);

  const ok = await call(token, "PUT", "/v1/admin/apps/sample/manifest", { json: sample });
  const reg = (await read(ok))?.data;
  check("the sample manifest registers", (ok.status === 200 || ok.status === 201) && reg?.app?.id === "sample", `status ${ok.status}`);
  const again = await call(token, "PUT", "/v1/admin/apps/sample/manifest", { json: sample });
  check("registering it again changes nothing", again.status === 200 && (await read(again))?.data?.changed === false);

  // FC5: the tool catalog, uploaded after the manifest by the same identity.
  const noTokenCatalog = await call(null, "PUT", "/v1/admin/apps/sample/catalog", { json: sampleTools });
  check("a catalog without a deploy identity is refused (401)", noTokenCatalog.status === 401, `status ${noTokenCatalog.status}`);
  const badCatalog = await call(token, "PUT", "/v1/admin/apps/sample/catalog", { json: { ...sampleTools, tools: [{ ...sampleTools.tools[0], name: "Bad Name" }, sampleTools.tools[0]] } });
  const catalogPaths = ((await read(badCatalog))?.error?.details?.catalog ?? []).map((e) => e.path);
  check("an invalid catalog is refused (422) with its paths", badCatalog.status === 422 && catalogPaths.includes("tools[0].name"), `status ${badCatalog.status} ${JSON.stringify(catalogPaths)}`);
  const catalog = await call(token, "PUT", "/v1/admin/apps/sample/catalog", { json: sampleTools });
  const stored = (await read(catalog))?.data?.catalog;
  check("the sample's tool catalog registers", (catalog.status === 200 || catalog.status === 201) && stored?.tools === sampleTools.tools.length, `status ${catalog.status}`);
  const catalogAgain = await call(token, "PUT", "/v1/admin/apps/sample/catalog", { json: sampleTools });
  check("uploading the same catalog changes nothing", catalogAgain.status === 200 && (await read(catalogAgain))?.data?.changed === false);
}

// ── The registry as the launcher, nav and Open with read it ─
const listed = ((await read(await call(null, "GET", "/v1/apps")))?.data?.apps ?? []).find((a) => a.id === "sample");
if (!listed) {
  check("the sample is registered (run with a deploy identity once)", false, "not in GET /v1/apps");
}
check("the sample is available (jobs-worker binds its runner)", listed.status === "available", `${listed.status} ${listed.reason ?? ""}`);
check(`its editor is templated for ${ENV}`, listed.routes.editor === sample.routes.editor.replace("{env}", ENV), listed.routes.editor);
check("its nav page is templated", listed.routes.pages[0]?.url === sample.routes.pages[0].url.replace("{env}", ENV));
check("it opens .txt from the drive", listed.fileTypes.some((ft) => ft.opens && ft.extensions.includes("txt")));
const one = await read(await call(null, "GET", "/v1/apps/sample"));
check("GET /v1/apps/sample returns its manifest", one?.data?.app?.manifest?.id === "sample");
check("the sample offers its tools in the cloud and in a session (FC7)", JSON.stringify(listed.executors) === JSON.stringify(["cloud", "session"]), JSON.stringify(listed.executors));
check("an unknown app is 404", (await call(null, "GET", "/v1/apps/no-such-app")).status === 404);

// ── Per-org enablement ──────────────────────────────────────
const ana = await signIn(`fc3-e2e-a-${run}@example.com`);
const ben = await signIn(`fc3-e2e-b-${run}@example.com`);
const orgA = await orgOf(ana, "AppsA");
const orgB = await orgOf(ben, "AppsB");
check("org apps need a session", (await call(null, "GET", `/v1/organizations/${orgA}/apps`)).status === 401);
const listA = (await read(await call(ana, "GET", `/v1/organizations/${orgA}/apps`)))?.data?.apps ?? [];
check("the sample is on by default in a new org", listA.find((a) => a.appId === "sample")?.enabled === true);
const off = await call(ana, "PATCH", `/v1/organizations/${orgA}/apps/sample`, { json: { enabled: false } });
check("an org admin turns it off", off.status === 200 && (await read(off))?.data?.app?.enabled === false, `status ${off.status}`);
const listA2 = (await read(await call(ana, "GET", `/v1/organizations/${orgA}/apps`)))?.data?.apps ?? [];
check("…and it reads as off", listA2.find((a) => a.appId === "sample")?.enabled === false);
const listB = (await read(await call(ben, "GET", `/v1/organizations/${orgB}/apps`)))?.data?.apps ?? [];
check("another org is unaffected", listB.find((a) => a.appId === "sample")?.enabled === true);
check("another org's member cannot read it (404)", (await call(ben, "GET", `/v1/organizations/${orgA}/apps`)).status === 404);
check("…or change it (404)", (await call(ben, "PATCH", `/v1/organizations/${orgA}/apps/sample`, { json: { enabled: true } })).status === 404);
const on = await call(ana, "PATCH", `/v1/organizations/${orgA}/apps/sample`, { json: { enabled: true } });
check("the admin turns it back on", on.status === 200);

console.log(`\n${passed} checks passed against ${API}`);
