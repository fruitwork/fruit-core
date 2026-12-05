#!/usr/bin/env node
// Fail a core deploy that names a missing app worker (design §2.4, FC-A; FC4).
//
// APP_<ID> (api-edge) and RUNNER_<ID> (jobs-worker) bindings point at workers the apps deploy
// from their own repositories. fleet-stubs.mjs never places a placeholder for them, so a binding
// to a worker that does not exist would fail the deploy anyway (Cloudflare code 10143); this
// step fails it first, by name, before anything is uploaded.
//
//   node tooling/deploy/app-bindings.mjs --root ../.. --app jobs-worker           # pre-deploy
//   node tooling/deploy/app-bindings.mjs --root . --app jobs-worker --env stage --list
//
// The environment is --env, else ORUN_ENVIRONMENT. Checking needs CLOUDFLARE_ACCOUNT_ID and
// CLOUDFLARE_API_TOKEN (as the deploy step has them); CLOUDFLARE_API_BASE_URL overrides the API.
// An environment that names no app workers passes without them.

import * as fs from "node:fs";
import * as path from "node:path";
import { isAppBinding, parseJsonc } from "./fleet-stubs.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

/** The app-worker bindings one app's config names in an environment: [{binding, service}]. */
export function appBindings(root, app, env) {
  for (const name of ["wrangler.template.jsonc", "wrangler.jsonc"]) {
    const file = path.join(root, "apps", app, name);
    if (!fs.existsSync(file)) continue;
    const config = parseJsonc(fs.readFileSync(file, "utf8"));
    const services = [...(config.services ?? []), ...(config.env?.[env]?.services ?? [])];
    return services.filter((s) => s?.service && isAppBinding(s.binding)).map((s) => ({ binding: s.binding, service: s.service }));
  }
  throw new Error(`no wrangler config for apps/${app}`);
}

/** Which of the bindings' workers do not exist. Throws on an answer that is neither. */
export async function missingWorkers(bindings, { account, token, base, fetchImpl = fetch }) {
  const missing = [];
  for (const b of bindings) {
    const res = await fetchImpl(`${base}/accounts/${account}/workers/scripts/${encodeURIComponent(b.service)}/settings`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) continue;
    if (res.status === 404) missing.push(b);
    else throw new Error(`checking ${b.service}: HTTP ${res.status}`);
  }
  return missing;
}

async function main() {
  const root = arg("--root", ".");
  const app = arg("--app", "");
  const env = arg("--env", process.env.ORUN_ENVIRONMENT || "");
  if (!app || !env) {
    console.error("app-bindings: --app and an environment (--env or ORUN_ENVIRONMENT) are required");
    process.exit(2);
  }
  const bindings = appBindings(root, app, env);
  if (process.argv.includes("--list")) {
    for (const b of bindings) console.log(`${b.binding} → ${b.service}`);
    return;
  }
  if (bindings.length === 0) {
    console.log(`app-bindings: ${app} names no app workers in ${env}`);
    return;
  }
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) {
    console.error("app-bindings: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required");
    process.exit(2);
  }
  const base = (process.env.CLOUDFLARE_API_BASE_URL || "https://api.cloudflare.com/client/v4").replace(/\/$/, "");
  const missing = await missingWorkers(bindings, { account, token, base });
  if (missing.length) {
    for (const b of missing) console.error(`app-bindings: ${app} in ${env} binds ${b.binding} to ${b.service}, which does not exist. Deploy that app first, or remove the binding.`);
    process.exit(1);
  }
  console.log(`app-bindings: all ${bindings.length} app workers ${app} binds in ${env} exist: ${bindings.map((b) => b.service).join(", ")}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`app-bindings: ${err?.message ?? err}`);
    process.exit(1);
  });
}
