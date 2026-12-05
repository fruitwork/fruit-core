// The app registry at the edge (FC3): deploy identities are GitHub Actions OIDC tokens for the
// app's repository on main, with this environment's audience; reads are public and carry the
// edge's APP_* bindings to config-worker.
import { handleAppsRoute, isAppsRoute, appBindings, resetRunnersCache, runnerBindings } from "@api-edge/apps-facade";
import { parseDeployers, resetJwksCache, verifyDeployIdentity } from "@api-edge/github-oidc";
import type { Env } from "@api-edge/env";

const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const DEPLOYERS = JSON.stringify({ pdf: ["fruitwork/fruit-pdf"], sample: ["fruitwork/fruit-core"] });
const NOW = Date.parse("2026-12-05T10:00:00Z");

let keyPair: CryptoKeyPair;
let jwk: JsonWebKey;
let jwksCalls = 0;
const fetcher = (async () => {
  jwksCalls++;
  return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1", alg: "RS256", use: "sig" }] }), { headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

async function token(claims: Record<string, unknown>, opts: { kid?: string; alg?: string; key?: CryptoKey } = {}): Promise<string> {
  const head = enc({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const body = enc({
    iss: "https://token.actions.githubusercontent.com",
    aud: "fruit-core-stage",
    exp: NOW / 1000 + 300,
    nbf: NOW / 1000 - 10,
    repository: "fruitwork/fruit-pdf",
    ref: "refs/heads/main",
    sha: "4e8f6268ce6b88edf33a17c622907e9f50256891",
    ...claims,
  });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", opts.key ?? keyPair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

beforeAll(async () => {
  keyPair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  jwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey;
});
beforeEach(() => resetJwksCache());

const verify = (t: string, app = "pdf", env = "stage") => verifyDeployIdentity(t, app, env, DEPLOYERS, { fetcher, now: NOW });

describe("deploy identity (GitHub Actions OIDC)", () => {
  it("accepts the app's repository on main, naming it as the identity, and caches the keys", async () => {
    jwksCalls = 0;
    const r = await verify(await token({}));
    expect(r).toMatchObject({ ok: true, identity: "repo:fruitwork/fruit-pdf@refs/heads/main#4e8f6268ce6b" });
    await verify(await token({}));
    expect(jwksCalls).toBe(1);
  });

  it("refuses a bad token with 401: signature, audience, issuer, expiry, algorithm, key", async () => {
    const other = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const cases: Array<[string, Promise<string> | string]> = [
      ["bad signature", token({}, { key: other.privateKey })],
      ["audience must be fruit-core-stage", token({ aud: "fruit-core-prod" })],
      ["wrong issuer", token({ iss: "https://evil.example" })],
      ["expired", token({ exp: NOW / 1000 - 3600 })],
      ["not yet valid", token({ nbf: NOW / 1000 + 3600 })],
      ["unsupported token algorithm", token({}, { alg: "HS256" })],
      ["unknown signing key", token({}, { kid: "nope" })],
      ["not a JWT", "abc"],
    ];
    for (const [message, t] of cases) {
      expect(await verify(await t)).toEqual({ ok: false, status: 401, message });
    }
  });

  it("refuses another repository or another ref with 403", async () => {
    expect(await verify(await token({ repository: "fruitwork/fruit-core" }))).toEqual({ ok: false, status: 403, message: "fruitwork/fruit-core may not register pdf in stage" });
    expect(await verify(await token({ ref: "refs/heads/feature" }))).toEqual({ ok: false, status: 403, message: "registrations come from refs/heads/main, not refs/heads/feature" });
    expect(await verify(await token({}), "sample")).toMatchObject({ ok: false, status: 403 });
    expect(await verifyDeployIdentity(await token({}), "pdf", "stage", "not json", { fetcher, now: NOW })).toMatchObject({ ok: false, status: 403 });
  });

  it("parses APP_DEPLOYERS defensively", () => {
    expect(parseDeployers(DEPLOYERS)).toEqual({ pdf: ["fruitwork/fruit-pdf"], sample: ["fruitwork/fruit-core"] });
    expect(parseDeployers('{"pdf": "fruitwork/fruit-pdf", "x": [1, "a/b"]}')).toEqual({ x: ["a/b"] });
    expect(parseDeployers("[]")).toEqual({});
    expect(parseDeployers(undefined)).toEqual({});
  });
});

describe("apps facade", () => {
  const seen: Request[] = [];
  const configWorker = { fetch: async (url: string, init: RequestInit) => (seen.push(new Request(url, init)), new Response(JSON.stringify({ data: {} }), { status: 200 })) };
  const env = { ENVIRONMENT: "stage", APP_DEPLOYERS: DEPLOYERS, CONFIG_WORKER: configWorker, APP_PDF: { fetch: () => null }, APP_NOT_A_BINDING: "x" } as unknown as Env;

  it("matches the registry's routes and no others", () => {
    for (const p of ["/v1/apps", "/v1/apps/pdf", "/v1/admin/apps/pdf/manifest", "/v1/admin/apps/pdf/catalog", "/v1/organizations/org_1/apps", "/v1/organizations/org_1/apps/pdf"]) expect(isAppsRoute(p)).toBe(true);
    for (const p of ["/v1/apps/pdf/envelopes", "/v1/apps/PDF", "/v1/admin/apps", "/v1/admin/apps/pdf/tools", "/v1/organizations/org_1/apps/pdf/x"]) expect(isAppsRoute(p)).toBe(false);
  });

  it("lists only real APP_* service bindings", () => {
    expect(appBindings(env)).toEqual(["APP_PDF"]);
  });

  it("forwards a public read with the bindings, and refuses writes on the public routes", async () => {
    seen.length = 0;
    const res = await handleAppsRoute(new Request("https://api/v1/apps"), env, "req_1", "/v1/apps");
    expect(res.status).toBe(200);
    expect(seen[0]!.url).toBe("https://config.internal/v1/apps");
    expect(seen[0]!.headers.get("x-edge-app-bindings")).toBe("APP_PDF");
    expect(seen[0]!.headers.get("x-deploy-identity")).toBeNull();
    expect((await handleAppsRoute(new Request("https://api/v1/apps", { method: "POST" }), env, "req_1", "/v1/apps")).status).toBe(405);
  });

  it("registers only with a verified deploy identity, which it passes on; a client cannot forge the header", async () => {
    seen.length = 0;
    const put = (headers: Record<string, string>) =>
      handleAppsRoute(new Request("https://api/v1/admin/apps/pdf/manifest", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: "{}" }), env, "req_1", "/v1/admin/apps/pdf/manifest", { fetcher });
    expect((await put({ "x-deploy-identity": "repo:forged" })).status).toBe(401);
    // Real time: the facade checks tokens against the clock.
    const now = Math.floor(Date.now() / 1000);
    const live = (claims: Record<string, unknown> = {}) => token({ exp: now + 300, nbf: now - 10, ...claims });
    expect((await put({ authorization: `Bearer ${await live({ repository: "fruitwork/fruit-core" })}` })).status).toBe(403);
    expect(seen).toHaveLength(0);
    expect((await put({ authorization: `Bearer ${await live()}`, "x-deploy-identity": "repo:forged" })).status).toBe(200);
    expect(seen[0]!.headers.get("x-deploy-identity")).toBe("repo:fruitwork/fruit-pdf@refs/heads/main#4e8f6268ce6b");
    expect(await seen[0]!.text()).toBe("{}");
  });

  it("uploads a tool catalog (FC5) only with the same verified deploy identity", async () => {
    seen.length = 0;
    const put = (headers: Record<string, string>) =>
      handleAppsRoute(new Request("https://api/v1/admin/apps/pdf/catalog", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: "{}" }), env, "req_1", "/v1/admin/apps/pdf/catalog", { fetcher });
    expect((await put({})).status).toBe(401);
    const now = Math.floor(Date.now() / 1000);
    expect((await put({ authorization: `Bearer ${await token({ exp: now + 300, nbf: now - 10, repository: "fruitwork/fruit-core" })}` })).status).toBe(403);
    expect(seen).toHaveLength(0);
    expect((await put({ authorization: `Bearer ${await token({ exp: now + 300, nbf: now - 10 })}` })).status).toBe(200);
    expect(seen[0]!.url).toBe("https://config.internal/v1/admin/apps/pdf/catalog");
    expect(seen[0]!.headers.get("x-deploy-identity")).toMatch(/^repo:fruitwork\/fruit-pdf@refs\/heads\/main#/);
  });

  it("adds jobs-worker's RUNNER_* bindings (FC4), asked once a minute, and none when it cannot answer", async () => {
    resetRunnersCache();
    let asked = 0;
    let answer: unknown = { data: { runners: ["RUNNER_SAMPLE", "not a binding", 7] } };
    const jobs = { fetch: async () => (asked++, answer instanceof Error ? Promise.reject(answer) : Response.json(answer)) };
    const withJobs = { ...env, JOBS_WORKER: jobs } as unknown as Env;
    seen.length = 0;
    await handleAppsRoute(new Request("https://api/v1/apps"), withJobs, "req_1", "/v1/apps");
    expect(seen[0]!.headers.get("x-edge-app-bindings")).toBe("APP_PDF,RUNNER_SAMPLE");
    await handleAppsRoute(new Request("https://api/v1/apps/sample"), withJobs, "req_1", "/v1/apps/sample");
    expect(asked).toBe(1);
    expect(await runnerBindings(withJobs, Date.now() + 61_000)).toEqual(["RUNNER_SAMPLE"]);
    expect(asked).toBe(2);
    resetRunnersCache();
    answer = new Error("down");
    expect(await runnerBindings(withJobs)).toEqual([]);
    expect(await runnerBindings(env)).toEqual([]);
  });
});
