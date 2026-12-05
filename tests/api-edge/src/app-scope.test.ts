// App tokens at the edge (FC6; PW11, risk PW-N): a `fwa_` token reaches only its app's routes in
// its one org, for its one document when it names one; everything else answers 404, as if it did
// not exist. A job may name only the token's own app. Ported from Pagewell's editor-token tests.
import worker from "@api-edge/index";
import { appScopeAllows, appScopeAllowsBody, appScopeNeedsBody } from "@api-edge/app-scope";

const ORG = "org_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_ORG = "org_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DOC = "doc_11111111111111111111111111111111";
const OTHER_DOC = "doc_22222222222222222222222222222222";
const scope = { kind: "app" as const, appId: "pdf", orgId: ORG, documentId: DOC as string | null };
const orgScope = { kind: "app" as const, appId: "pdf", orgId: ORG, documentId: null };
const A = `/v1/organizations/${ORG}`;

describe("appScopeAllows", () => {
  it.each([
    ["GET", `${A}/documents/${DOC}`],
    ["GET", `${A}/documents/${DOC}/content`],
    ["POST", `${A}/documents/${DOC}/versions`],
    ["PUT", `${A}/documents/${DOC}/versions/3/thumbnail`],
    ["PUT", `${A}/documents/${DOC}/versions/3/text`],
    ["GET", `${A}/documents/${DOC}/versions/3/text`],
    ["GET", `${A}/documents/${DOC}/threads`],
    ["POST", `${A}/documents/${DOC}/threads`],
    ["POST", `${A}/threads/thr_1/comments`],
    ["PATCH", `${A}/threads/thr_1`],
    ["POST", `${A}/documents/${DOC}/room/ticket`],
    ["POST", `${A}/documents`],
    ["POST", `${A}/ask`],
    ["POST", `${A}/agent`],
    ["POST", `${A}/envelopes`],
    ["POST", `${A}/envelopes/env_1/send`],
    ["POST", `${A}/jobs`],
    ["GET", `${A}/jobs/job_1`],
    ["GET", `${A}/jobs/job_1/files/result.pdf`],
  ])("allows %s %s", (method, path) => {
    expect(appScopeAllows(scope, method, path)).toBe(true);
  });

  it.each([
    // Another document, another org, the org itself.
    ["GET", `${A}/documents/${OTHER_DOC}`],
    ["GET", `${A}/documents/${OTHER_DOC}/content`],
    ["GET", `/v1/organizations/${OTHER_ORG}/documents/${DOC}`],
    ["GET", `/v1/organizations/${ORG}`],
    ["GET", `/v1/organizations`],
    // Listing, trashing, renaming or resharing the document.
    ["GET", `${A}/documents`],
    ["DELETE", `${A}/documents/${DOC}`],
    ["PATCH", `${A}/documents/${DOC}`],
    ["GET", `${A}/documents/${DOC}/grants`],
    ["POST", `${A}/documents/${DOC}/grants`],
    ["POST", `${A}/documents/${DOC}/links`],
    ["POST", `${A}/documents/${DOC}/versions/2/restore`],
    // The org's people, keys, settings, money, MCP, spaces, audit.
    ["GET", `${A}/members`],
    ["POST", `${A}/api-keys`],
    ["GET", `${A}/billing`],
    ["GET", `${A}/mcp/connections`],
    ["POST", `${A}/spaces`],
    ["GET", `${A}/audit`],
    ["GET", `${A}/envelopes`],
    ["GET", `${A}/jobs`],
    // Identity: no minting from an app token, no session, no logout, no profile.
    ["POST", "/v1/auth/editor-tokens"],
    ["POST", "/v1/auth/app-tokens"],
    ["GET", "/v1/auth/session"],
    ["GET", "/v1/auth/profile"],
    // Tricks.
    ["GET", `${A}/documents/${DOC}/../${OTHER_DOC}`],
    ["GET", `${A}/documents/${DOC}%2f..%2f${OTHER_DOC}`],
    ["GET", `${A}/documents/${DOC}x`],
    ["GET", `${A}x/documents/${DOC}`],
  ])("refuses %s %s", (method, path) => {
    expect(appScopeAllows(scope, method, path)).toBe(false);
  });
});

describe("worker.fetch with an app token", () => {
  const editorToken = `fwa_${"a".repeat(64)}`;
  const calls: string[] = [];
  const identity = (resolved: unknown, status = 200) =>
    ({
      fetch(input: string | Request | URL): Promise<Response> {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        calls.push(url);
        return Promise.resolve(Response.json({ data: resolved, meta: { requestId: "req_inner", cursor: null } }, { status }));
      },
      connect() {
        throw new Error("not implemented");
      },
    }) as unknown as Fetcher;
  const files = {
    fetch(): Promise<Response> {
      return Promise.resolve(Response.json({ data: { document: { id: DOC } }, meta: { requestId: "req_files", cursor: null } }));
    },
    connect() {
      throw new Error("not implemented");
    },
  } as unknown as Fetcher;
  const user = { actorType: "user", actorId: "usr_1", email: "user@example.com" };
  const req = (path: string, method = "GET") =>
    new Request(`https://api.example.com${path}`, { method, headers: { authorization: `Bearer ${editorToken}` } });

  beforeEach(() => {
    calls.length = 0;
  });

  it("reaches its document", async () => {
    const env = { IDENTITY_WORKER: identity({ actor: { ...user, scope } }), FILES_WORKER: files, ENVIRONMENT: "test" };
    const res = await worker.fetch(req(`${A}/documents/${DOC}`), env as never);
    expect(res.status).toBe(200);
  });

  it("gets 404 on another document and on the org's members, without reaching a worker beyond identity", async () => {
    const env = { IDENTITY_WORKER: identity({ actor: { ...user, scope } }), FILES_WORKER: files, ENVIRONMENT: "test" };
    for (const path of [`${A}/documents/${OTHER_DOC}`, `${A}/members`, "/v1/auth/editor-tokens", "/v1/auth/app-tokens"]) {
      const res = await worker.fetch(req(path, path.endsWith("-tokens") ? "POST" : "GET"), env as never);
      expect(res.status).toBe(404);
    }
    expect(calls.every((u) => u.includes("/v1/auth/resolve"))).toBe(true);
  });

  it("is refused (401) when identity resolves it without a scope, never acting with full access", async () => {
    const env = { IDENTITY_WORKER: identity({ actor: user }), FILES_WORKER: files, ENVIRONMENT: "test" };
    const res = await worker.fetch(req(`${A}/documents/${DOC}`), env as never);
    expect(res.status).toBe(401);
  });

  it("a job, an ask or a signature request naming another document is a 404 that never reaches the worker (PW-69)", async () => {
    const reached: string[] = [];
    const downstream = {
      fetch(input: string | Request): Promise<Response> {
        reached.push(typeof input === "string" ? input : input.url);
        return Promise.resolve(Response.json({ data: { job: { id: "job_x", status: "queued" } }, meta: { requestId: "r", cursor: null } }, { status: 202 }));
      },
      connect() {
        throw new Error("not implemented");
      },
    } as unknown as Fetcher;
    const env = { IDENTITY_WORKER: identity({ actor: { ...user, scope } }), FILES_WORKER: files, JOBS_WORKER: downstream, AI_WORKER: downstream, SIGN_WORKER: downstream, ENVIRONMENT: "test" };
    const post = (path: string, body: unknown) =>
      new Request(`https://api.example.com${path}`, { method: "POST", headers: { authorization: `Bearer ${editorToken}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    for (const [path, body] of [
      [`${A}/jobs`, { app: "pdf", operation: "text", documentIds: [OTHER_DOC] }],
      [`${A}/jobs`, { app: "pdf", operation: "merge", documentIds: [DOC, OTHER_DOC] }],
      // Another app's job on its own document (FC6), or a job that names no app.
      [`${A}/jobs`, { app: "sample", operation: "copies", documentIds: [DOC] }],
      [`${A}/jobs`, { operation: "print", documentIds: [DOC] }],
      [`${A}/ask`, { question: "What is in it?", documentIds: [OTHER_DOC] }],
      [`${A}/ask`, { question: "What do I have?" }],
      [`${A}/envelopes`, { title: "x", documents: [{ documentId: OTHER_DOC }], signers: [], fields: [] }],
    ] as const) {
      expect((await worker.fetch(post(path, body), env as never)).status).toBe(404);
    }
    expect(reached).toEqual([]);
    // Its own document goes through, body intact.
    const own = await worker.fetch(post(`${A}/jobs`, { app: "pdf", operation: "print", documentIds: [DOC] }), env as never);
    expect(own.status).toBe(202);
    expect(reached).toHaveLength(1);
  });

  it("is refused (401) when identity does not know it", async () => {
    const env = { IDENTITY_WORKER: identity({}, 401), FILES_WORKER: files, ENVIRONMENT: "test" };
    const res = await worker.fetch(req(`${A}/documents/${DOC}`), env as never);
    expect(res.status).toBe(401);
  });
});

describe("appScopeAllowsBody (PW-69)", () => {
  it("applies to POST /jobs, /ask, /agent and /envelopes under the token's org only", () => {
    expect(appScopeNeedsBody(scope, "POST", `${A}/jobs`)).toBe(true);
    expect(appScopeNeedsBody(scope, "POST", `${A}/agent`)).toBe(true);
    expect(appScopeNeedsBody(scope, "GET", `${A}/jobs/job_1`)).toBe(false);
    expect(appScopeNeedsBody(scope, "POST", `${A}/documents/${DOC}/versions`)).toBe(false);
  });

  it.each([
    ["the editor's ask", { question: "q", documentIds: [DOC] }, true],
    ["the editor's agent step", { documentId: DOC, messages: [], context: { pageCount: 3 } }, true],
    ["the editor's print", { app: "pdf", operation: "print", documentIds: [DOC], version: 2 }, true],
    ["the assistant's signature request", { documents: [{ documentId: DOC }], fields: [{ documentId: DOC, page: 1 }] }, true],
    ["another document", { documentIds: [OTHER_DOC] }, false],
    ["its own and another", { documentIds: [DOC, OTHER_DOC] }, false],
    ["another, nested", { documents: [{ documentId: DOC }], fields: [{ documentId: OTHER_DOC }] }, false],
    ["no document at all (an ask over the whole drive)", { question: "q" }, false],
    ["documentIds that is not a list", { documentIds: DOC }, false],
    ["a document id that is not a string", { documentId: 7 }, false],
  ])("%s", (_label, body, ok) => {
    expect(appScopeAllowsBody(scope, JSON.stringify(body))).toBe(ok);
  });

  it.each([
    ["its own app", { app: "pdf", operation: "print", documentIds: [DOC] }, true],
    ["another app (FC6)", { app: "sample", operation: "copies", documentIds: [DOC] }, false],
    ["no app", { operation: "print", documentIds: [DOC] }, false],
    ["an app that is not a string", { app: ["pdf"], operation: "print", documentIds: [DOC] }, false],
  ])("a job naming %s", (_label, body, ok) => {
    expect(appScopeAllowsBody(scope, JSON.stringify(body), `${A}/jobs`)).toBe(ok);
  });

  it("refuses a body that is not JSON or is too large", () => {
    expect(appScopeAllowsBody(scope, "not json")).toBe(false);
    expect(appScopeAllowsBody(scope, JSON.stringify({ documentIds: [DOC], pad: "x".repeat(300 * 1024) }))).toBe(false);
  });
});

describe("an app token renews itself (PW-91)", () => {
  it("may POST /v1/auth/app-tokens/renew (or its pre-FC6 name) and nothing else under /v1/auth", () => {
    expect(appScopeAllows(scope, "POST", "/v1/auth/app-tokens/renew")).toBe(true);
    expect(appScopeAllows(scope, "POST", "/v1/auth/editor-tokens/renew")).toBe(true);
    expect(appScopeAllows(scope, "GET", "/v1/auth/app-tokens/renew")).toBe(false);
    expect(appScopeAllows(scope, "POST", "/v1/auth/app-tokens")).toBe(false);
    expect(appScopeAllows(scope, "GET", "/v1/auth/editor-tokens/renew")).toBe(false);
    expect(appScopeAllows(scope, "POST", "/v1/auth/editor-tokens")).toBe(false);
    expect(appScopeAllows(scope, "GET", "/v1/auth/session")).toBe(false);
  });
});

describe("the editor reads who can be mentioned on its document (PW-95)", () => {
  it("GET people on its own document only", () => {
    expect(appScopeAllows(scope, "GET", `${A}/documents/${DOC}/people`)).toBe(true);
    expect(appScopeAllows(scope, "GET", `${A}/documents/${OTHER_DOC}/people`)).toBe(false);
    expect(appScopeAllows(scope, "POST", `${A}/documents/${DOC}/people`)).toBe(false);
    expect(appScopeAllows(scope, "GET", `/v1/organizations/${OTHER_ORG}/documents/${DOC}/people`)).toBe(false);
    expect(appScopeAllows(scope, "GET", `${A}/members`)).toBe(false);
  });
});

describe("the editor reads its document's thumbnail while loading (PW-116)", () => {
  it("GET and PUT on its own document's version thumbnail only", () => {
    expect(appScopeAllows(scope, "GET", `${A}/documents/${DOC}/versions/3/thumbnail`)).toBe(true);
    expect(appScopeAllows(scope, "PUT", `${A}/documents/${DOC}/versions/3/thumbnail`)).toBe(true);
    expect(appScopeAllows(scope, "GET", `${A}/documents/${OTHER_DOC}/versions/3/thumbnail`)).toBe(false);
    expect(appScopeAllows(scope, "DELETE", `${A}/documents/${DOC}/versions/3/thumbnail`)).toBe(false);
  });
});

describe("an app token without a document: the app's org-level pages (FC6)", () => {
  it.each([
    ["GET", `${A}/documents`],
    ["POST", `${A}/documents`],
    ["POST", `${A}/jobs`],
    ["GET", `${A}/jobs/job_1`],
    ["GET", `${A}/jobs/job_1/files/result.pdf`],
    ["POST", "/v1/auth/app-tokens/renew"],
  ])("allows %s %s", (method, path) => {
    expect(appScopeAllows(orgScope, method, path)).toBe(true);
  });

  it.each([
    // Any one document's bytes or versions: open it from the drive for a document's token.
    ["GET", `${A}/documents/${DOC}`],
    ["GET", `${A}/documents/${DOC}/content`],
    ["POST", `${A}/documents/${DOC}/versions`],
    ["POST", `${A}/ask`],
    ["POST", `${A}/agent`],
    ["POST", `${A}/envelopes`],
    ["GET", `${A}/members`],
    ["GET", `${A}/jobs`],
    ["GET", `/v1/organizations/${OTHER_ORG}/documents`],
    ["POST", `/v1/organizations/${OTHER_ORG}/jobs`],
    ["POST", "/v1/auth/app-tokens"],
  ])("refuses %s %s", (method, path) => {
    expect(appScopeAllows(orgScope, method, path)).toBe(false);
  });

  it("runs only its own app's jobs, on any document the user can reach", () => {
    expect(appScopeNeedsBody(orgScope, "POST", `${A}/jobs`)).toBe(true);
    expect(appScopeAllowsBody(orgScope, JSON.stringify({ app: "pdf", operation: "merge", documentIds: [DOC, OTHER_DOC] }), `${A}/jobs`)).toBe(true);
    expect(appScopeAllowsBody(orgScope, JSON.stringify({ app: "sample", operation: "copies", documentIds: [DOC] }), `${A}/jobs`)).toBe(false);
    expect(appScopeAllowsBody(orgScope, JSON.stringify(["pdf"]), `${A}/jobs`)).toBe(false);
  });
});
