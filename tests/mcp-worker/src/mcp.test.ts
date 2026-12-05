import { toPublic } from "@mcp-worker/ids";
import type { Principal } from "@mcp-worker/auth";
import { TOOLS } from "@mcp-worker/tools";
import { resetCatalogCaches } from "@mcp-worker/catalogs";
import { createAppsRepository } from "@saas/db/apps";
import { createSqlExecutor } from "@saas/db/d1";
import { fixturePdf, mcpWorld, type McpWorld } from "./harness.js";

// Fruit.work's remote MCP server (PW7) through mcp-worker's router, against the real files,
// review, sign and pdf-jobs workers: the transport, every tool, confirmations, people-only
// tools, isolation per tool, and one audit entry and one usage record per call.

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const A = `/v1/organizations/${toPublic("org", ORG_A)}`;
const ALICE = "usr_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; // owner of A
const BOB = "usr_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"; // owner of B
const VERA = "usr_cccccccccccccccccccccccccccccccc"; // viewer of A
const SP_A = "sp_a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"; // an API key's principal, builder in A
const SP_AV = "sp_a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"; // a viewer key in A
const SP_B = "sp_b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1"; // a key in B
const KEY_A = "pwk_test_aaaaaaaaaaaaaaaaaaaaaaaa";
const KEY_AV = "pwk_test_vvvvvvvvvvvvvvvvvvvvvvvv";
const KEY_B = "pwk_test_bbbbbbbbbbbbbbbbbbbbbbbb";
const OAUTH_ALICE = "pwo_at_test_alice_aaaaaaaaaaaaaaaa";
const OAUTH_BOB = "pwo_at_test_bob_bbbbbbbbbbbbbbbbbbb";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const person = (orgId: string, subjectId: string, email: string, client: string): Principal => ({ orgId, orgPublic: toPublic("org", orgId), subjectType: "user", subjectId, email, client, via: "oauth" });

/** A person approves (or declines) what an agent asked, through the console's route (PW-58). */
async function decide(w: McpWorld, approvalUrl: string, user: string, approve = true): Promise<Response> {
  const u = new URL(approvalUrl);
  return w.raw("POST", `/v1/organizations/${u.searchParams.get("org")}/mcp/approvals/${u.pathname.split("/").pop()}`, {
    user,
    email: `${user.slice(4, 8)}@example.com`,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ approve }),
  });
}

/** Ask, have `approver` approve, and return the token to go ahead with. */
async function approved(w: McpWorld, token: string, tool: string, args: Record<string, unknown>, approver: string): Promise<string> {
  const ask = await w.call(token, tool, args);
  expect(ask.structuredContent.error.code).toBe("confirmation_required");
  expect((await decide(w, ask.structuredContent.error.approvalUrl, approver)).status).toBe(200);
  return ask.structuredContent.error.confirmation as string;
}

function setup(): McpWorld {
  const w = mcpWorld();
  w.files.directory.add(ALICE, ORG_A, "owner");
  w.files.directory.add(BOB, ORG_B, "owner");
  w.files.directory.add(SP_A, ORG_A, "builder");
  w.files.directory.add(SP_AV, ORG_A, "viewer");
  w.files.directory.add(SP_B, ORG_B, "builder");
  w.keys.set(KEY_A, { actorType: "service_principal", actorId: SP_A, orgId: ORG_A });
  w.keys.set(KEY_AV, { actorType: "service_principal", actorId: SP_AV, orgId: toPublic("org", ORG_A) });
  w.keys.set(KEY_B, { actorType: "service_principal", actorId: SP_B, orgId: ORG_B });
  w.keys.set("sps_ses_console_session_token", { actorType: "user", actorId: ALICE, email: "alice@example.com" });
  w.oauth.set(OAUTH_ALICE, person(ORG_A, ALICE, "alice@example.com", "Claude"));
  w.oauth.set(OAUTH_BOB, person(ORG_B, BOB, "bob@example.com", "Claude"));
  return w;
}

async function upload(w: McpWorld, name: string, pages = 3): Promise<string> {
  const r = await w.files.request("POST", `${A}/documents?name=${encodeURIComponent(name)}`, { user: ALICE, body: fixturePdf(pages), headers: { "content-type": "application/pdf", "x-fruit-core-page-count": String(pages) } });
  expect(r.status).toBe(201);
  return ((await r.json()) as Json).data.document.id;
}

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

describe("mcp-worker: the transport", () => {
  it("needs a valid org-bound bearer on every request, and says where OAuth metadata lives", async () => {
    const w = setup();
    for (const token of [null, "not-a-real-token-at-all", "sps_ses_console_session_token"]) {
      const res = await w.post(token, rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }));
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain('resource_metadata="https://api.example.com/.well-known/oauth-protected-resource"');
    }
  });

  it("initializes (echoing a supported version), lists eleven tools with schemas and annotations, and pings", async () => {
    const w = setup();
    const res = await w.post(KEY_A, rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Inspector <x>", version: "1" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toMatch(/^mcs_[A-Za-z0-9_-]+\.[0-9a-f]{24}$/);
    const init = (await res.json()) as Json;
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.capabilities.tools).toBeDefined();
    expect(init.result.serverInfo.name).toBe("fruit-core");
    const newer = (await (await w.post(KEY_A, rpc("initialize", { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "t" } }))).json()) as Json;
    expect(newer.result.protocolVersion).toBe("2025-11-25");

    const list = (await (await w.post(KEY_A, rpc("tools/list", {}, 2))).json()) as Json;
    expect(list.result.tools.map((t: Json) => t.name)).toEqual(["drive_search", "drive_list", "doc_get", "doc_ask", "doc_versions", "doc_share", "comment_list", "comment_add", "tool_search", "tool_call", "job_status"]);
    for (const t of list.result.tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(typeof t.description).toBe("string");
      expect(typeof t.annotations.readOnlyHint).toBe("boolean");
    }
    expect(list.result.tools.find((t: Json) => t.name === "doc_share").annotations.destructiveHint).toBe(true);
    expect(((await (await w.post(KEY_A, rpc("ping", undefined, "p"))).json()) as Json).result).toEqual({});
  });

  it("accepts notifications with 202, refuses batches, bad JSON, bad versions and other methods", async () => {
    const w = setup();
    expect((await w.post(KEY_A, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await w.post(KEY_A, [rpc("ping"), rpc("ping", undefined, 2)])).status).toBe(400);
    const bad = await w.post(KEY_A, "{not json");
    expect([bad.status, ((await bad.json()) as Json).error.code]).toEqual([400, -32700]);
    expect((await w.post(KEY_A, rpc("ping"), { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
    expect((await w.post(KEY_A, rpc("ping"), { "mcp-protocol-version": "2025-06-18" })).status).toBe(200);
    expect(((await (await w.post(KEY_A, rpc("resources/list"))).json()) as Json).error.code).toBe(-32601);
    expect(((await (await w.post(KEY_A, rpc("tools/call", { name: "nope" }))).json()) as Json).error.code).toBe(-32602);
    const { route } = await import("@mcp-worker/router");
    expect((await route(new Request("http://mcp/mcp", { method: "GET", headers: { authorization: `Bearer ${KEY_A}` } }), w.env)).status).toBe(405);
    expect((await route(new Request("http://mcp/mcp", { method: "DELETE" }), w.env)).status).toBe(405);
  });

  it("defines a schema for every tool that refuses unknown arguments", () => {
    for (const t of TOOLS) expect(t.inputSchema.additionalProperties).toBe(false);
  });
});

describe("mcp-worker: drive tools", () => {
  it("drive_search finds by name, case-insensitively, wildcards taken literally, and only in the key's org", async () => {
    const w = setup();
    const invoice = await upload(w, "Invoice Acme 2026-10.pdf");
    await upload(w, "Contract Globex.pdf");
    await upload(w, "100% plan.pdf");
    const r = await w.call(KEY_A, "drive_search", { query: "acme" });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent.documents.map((d: Json) => d.id)).toEqual([invoice]);
    expect(r.structuredContent.documents[0]).toMatchObject({ name: "Invoice Acme 2026-10.pdf", pageCount: 3, currentVersion: 1 });
    expect((await w.call(KEY_A, "drive_search", { query: "%" })).structuredContent.documents.map((d: Json) => d.name)).toEqual(["100% plan.pdf"]);
    expect((await w.call(KEY_A, "drive_search", { query: "_" })).structuredContent.documents).toEqual([]);
    expect((await w.call(KEY_B, "drive_search", { query: "acme" })).structuredContent.documents).toEqual([]);
    const bad = await w.call(KEY_A, "drive_search", { query: "" });
    expect([bad.isError, bad.structuredContent.error.code]).toEqual([true, "invalid_arguments"]);
  });

  it("drive_list, doc_get with and without text, doc_versions", async () => {
    const w = setup();
    const doc = await upload(w, "Report.pdf", 2);
    expect((await w.call(KEY_A, "drive_list")).structuredContent.documents.map((d: Json) => d.id)).toEqual([doc]);
    const noText = await w.call(KEY_A, "doc_get", { documentId: doc, includeText: true });
    expect([noText.structuredContent.document.name, noText.structuredContent.text]).toEqual(["Report.pdf", null]);
    const put = await w.files.request("PUT", `${A}/documents/${doc}/versions/1/text`, { user: ALICE, json: { pages: [{ page: 1, text: "Generated text one" }, { page: 2, text: "Generated text two" }] } });
    expect(put.status).toBe(204);
    const withText = await w.call(KEY_A, "doc_get", { documentId: doc, includeText: true });
    expect(withText.structuredContent.text).toEqual({ text: "[page 1]\nGenerated text one\n\n[page 2]\nGenerated text two", truncated: false });
    expect((await w.call(KEY_A, "doc_get", { documentId: doc })).structuredContent.text).toBeUndefined();
    const versions = await w.call(KEY_A, "doc_versions", { documentId: doc });
    expect(versions.structuredContent.versions.map((v: Json) => v.version)).toEqual([1]);
  });
});

describe("mcp-worker: confirmations and sharing", () => {
  it("doc_share asks first, waits for a person, goes ahead with the token once, and refuses a token used, expired or for other arguments", async () => {
    const w = setup();
    const doc = await upload(w, "Invoice Acme.pdf");
    const args = { documentId: doc, email: "Rahul@Example.com", role: "viewer" };
    const ask = await w.call(KEY_A, "doc_share", args);
    expect([ask.isError, ask.structuredContent.error.code]).toEqual([true, "confirmation_required"]);
    const token = ask.structuredContent.error.confirmation as string;
    expect(token).toMatch(/^cfm_/);
    const approvalUrl = ask.structuredContent.error.approvalUrl as string;
    expect(approvalUrl).toMatch(new RegExp(`^https://console\\.example\\.com/mcp/approve/mca_[0-9a-f]{32}\\?org=org_`));
    expect(approvalUrl).not.toContain(token);
    // Nothing shared yet, and the agent cannot go ahead on its own (PW-58).
    expect(((await (await w.files.request("GET", `${A}/documents/${doc}/grants`, { user: ALICE })).json()) as Json).data.grants).toHaveLength(0);
    expect((await w.call(KEY_A, "doc_share", { ...args, confirmation: token })).structuredContent.error.code).toBe("confirmation_pending");
    // A key's call is decided by an admin: the viewer cannot see it; the owner approves.
    expect((await decide(w, approvalUrl, VERA)).status).toBe(404);
    expect((await decide(w, approvalUrl, ALICE)).status).toBe(200);
    expect((await decide(w, approvalUrl, ALICE)).status).toBe(409);

    const other = await w.call(KEY_A, "doc_share", { ...args, role: "editor", confirmation: token });
    expect(other.structuredContent.error.code).toBe("confirmation_invalid");
    const byB = await w.call(KEY_AV, "doc_share", { ...args, confirmation: token });
    expect(byB.structuredContent.error.code).toBe("confirmation_invalid");
    const done = await w.call(KEY_A, "doc_share", { ...args, confirmation: token });
    expect(done.isError).toBeUndefined();
    expect(done.structuredContent).toMatchObject({ shared: true, grant: { role: "viewer", email: "rahul@example.com" } });
    expect(((await (await w.files.request("GET", `${A}/documents/${doc}/grants`, { user: ALICE })).json()) as Json).data.grants).toHaveLength(1);
    expect((await w.call(KEY_A, "doc_share", { ...args, confirmation: token })).structuredContent.error.code).toBe("confirmation_invalid");

    const late = await approved(w, KEY_A, "doc_share", { ...args, email: "late@example.com" }, ALICE);
    w.files.now = new Date(w.files.now.getTime() + 11 * 60_000);
    expect((await w.call(KEY_A, "doc_share", { ...args, email: "late@example.com", confirmation: late })).structuredContent.error.code).toBe("confirmation_invalid");
    // The database never holds a token, only its hash.
    const rows = w.files.db.prepare("SELECT id FROM mcp_confirmations").all() as Array<{ id: string }>;
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.id))).toBe(true);
  });

  it("a viewer key cannot share even when confirmed: the drive says not_found", async () => {
    const w = setup();
    const doc = await upload(w, "Plan.pdf");
    const args = { documentId: doc, email: "x@example.com", role: "viewer" };
    const token = await approved(w, KEY_AV, "doc_share", args, ALICE);
    expect((await w.call(KEY_AV, "doc_share", { ...args, confirmation: token })).structuredContent.error.code).toBe("not_found");
  });

  it("a person's call is decided by that person only; a decline stops it for good (PW-58)", async () => {
    const w = setup();
    const doc = await upload(w, "Plan.pdf");
    const args = { documentId: doc, email: "y@example.com", role: "viewer" };
    const ask = await w.call(OAUTH_ALICE, "doc_share", args);
    const { approvalUrl, confirmation } = ask.structuredContent.error;
    const u = new URL(approvalUrl);
    const path = `/v1/organizations/${u.searchParams.get("org")}/mcp/approvals/${u.pathname.split("/").pop()}`;
    // Alice sees what it will do; Vera (same org) and Bob (another org) see nothing.
    const seen = ((await (await w.raw("GET", path, { user: ALICE, email: "alic@example.com" })).json()) as Json).data.approval;
    expect(seen).toMatchObject({ tool: "doc_share", title: expect.any(String), args: { documentId: doc, email: "y@example.com", role: "viewer" }, via: "oauth", status: "pending" });
    expect(JSON.stringify(seen)).not.toContain(confirmation);
    expect((await w.raw("GET", path, { user: VERA, email: "vera@example.com" })).status).toBe(404);
    expect((await w.raw("GET", path.replace(toPublic("org", ORG_A), toPublic("org", ORG_B)), { user: BOB, email: "bob@example.com" })).status).toBe(404);
    expect((await decide(w, approvalUrl, VERA)).status).toBe(404);
    // Declined: the call is refused, and cannot be approved afterwards.
    expect((await decide(w, approvalUrl, ALICE, false)).status).toBe(200);
    expect((await w.call(OAUTH_ALICE, "doc_share", { ...args, confirmation })).structuredContent.error.code).toBe("confirmation_declined");
    expect((await decide(w, approvalUrl, ALICE)).status).toBe(409);
    expect(((await (await w.files.request("GET", `${A}/documents/${doc}/grants`, { user: ALICE })).json()) as Json).data.grants).toHaveLength(0);
  });
});

describe("mcp-worker: review", () => {
  it("comment_add starts a thread and replies; comment_list shows them", async () => {
    const w = setup();
    const doc = await upload(w, "Draft.pdf", 2);
    const started = await w.call(OAUTH_ALICE, "comment_add", { documentId: doc, page: 2, text: "Generated comment: check the totals" });
    expect(started.isError).toBeUndefined();
    const threadId = started.structuredContent.threadId;
    expect(threadId).toMatch(/^thr_/);
    expect((await w.call(KEY_A, "comment_add", { documentId: doc, threadId, text: "Generated reply" })).structuredContent.replied).toBe(true);
    const list = await w.call(KEY_A, "comment_list", { documentId: doc });
    expect(list.structuredContent.threads).toHaveLength(1);
    expect(list.structuredContent.threads[0]).toMatchObject({ id: threadId, page: 2, status: "open" });
    expect(list.structuredContent.threads[0].comments.map((c: Json) => c.body)).toEqual(["Generated comment: check the totals", "Generated reply"]);
    expect((await w.call(KEY_A, "comment_add", { documentId: doc, page: 9, text: "x" })).structuredContent.error.code).toBe("validation_failed");
  });

  it("doc_ask asks ai-worker as the principal and returns the answer with its citations (PW-77)", async () => {
    const w = setup();
    const doc = await upload(w, "Invoice Acme.pdf", 2);
    const asked: Array<{ url: string; actor: string | null; body: Json }> = [];
    w.env.AI_WORKER = {
      async fetch(input: string | Request, init?: RequestInit) {
        const r = input instanceof Request ? input : new Request(input, init);
        asked.push({ url: r.url, actor: r.headers.get("x-actor-subject-id"), body: (await r.json()) as Json });
        return Response.json({ data: { answer: "Acme owes $1,200 [1].", citations: [{ documentId: doc, documentName: "Invoice Acme.pdf", page: 2, quote: "Total $1,200" }], withoutText: [] } });
      },
    } as unknown as Fetcher;
    const r = await w.call(KEY_A, "doc_ask", { question: "How much does Acme owe?", documentIds: [doc, doc] });
    expect(r.isError).toBeUndefined();
    expect(r.structuredContent).toMatchObject({ answer: "Acme owes $1,200 [1].", citations: [{ documentId: doc, page: 2 }], withoutText: [] });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toMatch(/^https:\/\/ai\.internal\/v1\/organizations\/org_[0-9a-f]{32}\/ask$/);
    expect(asked[0]!.body).toEqual({ question: "How much does Acme owe?", documentIds: [doc] });
    expect(asked[0]!.actor).toBeTruthy();
    // No documentIds: the recent documents the principal may read.
    await w.call(KEY_A, "doc_ask", { question: "Anything due?" });
    expect(asked[1]!.body).toEqual({ question: "Anything due?", documentIds: null });
    // Bad input never reaches ai-worker.
    for (const bad of [{ question: "" }, { question: "q", documentIds: [] }, { question: "q", documentIds: ["nope"] }]) {
      expect((await w.call(KEY_A, "doc_ask", bad)).isError).toBe(true);
    }
    expect(asked).toHaveLength(2);
  });

});

describe("mcp-worker: isolation, audit and metering", () => {
  it("every document tool answers not_found for another org's ids, the same as for a missing one", async () => {
    const w = setup();
    const doc = await upload(w, "Invoice Acme.pdf", 3);
    const missing = `doc_${"f".repeat(32)}`;
    const cases: Array<[string, string, Record<string, unknown>]> = [
      [KEY_B, "doc_get", { documentId: doc }],
      [KEY_B, "doc_versions", { documentId: doc }],
      [KEY_B, "comment_list", { documentId: doc }],
      [KEY_B, "comment_add", { documentId: doc, page: 1, text: "x" }],
      [OAUTH_BOB, "doc_get", { documentId: doc, includeText: true }],
      [KEY_A, "doc_get", { documentId: missing }],
    ];
    for (const [token, tool, args] of cases) {
      const r = await w.call(token, tool, args);
      expect([tool, r.isError, r.structuredContent.error.code]).toEqual([tool, true, "not_found"]);
      expect(r.content[0]!.text).not.toContain("Invoice");
    }
    for (const [token, tool] of [[KEY_B, "doc_share"]] as const) {
      const args = { documentId: doc, email: "x@example.com", role: "viewer" };
      const confirmation = await approved(w, token, tool, args, BOB);
      expect((await w.call(token, tool, { ...args, confirmation })).structuredContent.error.code).toBe("not_found");
    }
  });

  it("writes one audit entry and one usage record per call, naming the tool and client but never the arguments' text", async () => {
    const w = setup();
    const doc = await upload(w, "Invoice Acme.pdf");
    const before = (w.files.db.prepare("SELECT COUNT(*) AS n FROM events_audit_entries WHERE category = 'mcp'").get() as { n: number }).n;
    await w.call(OAUTH_ALICE, "comment_add", { documentId: doc, page: 1, text: "Generated secret-looking comment text" });
    await w.call(KEY_B, "doc_get", { documentId: doc });
    await w.call(KEY_A, "drive_search", { query: "acme" });
    const audit = w.files.db.prepare("SELECT org_id, description, actor_id FROM events_audit_entries WHERE category = 'mcp' ORDER BY rowid").all() as Array<Json>;
    expect(audit.length - before).toBe(3);
    expect(audit.map((a) => a.description)).toEqual(['Agent "Claude" called comment_add', "An API key called doc_get (not_found)", "An API key called drive_search"]);
    expect(audit.map((a) => a.org_id)).toEqual([ORG_A, ORG_B, ORG_A]);
    const events = w.files.db.prepare("SELECT * FROM events_event_log WHERE type = 'agent.tool_called'").all() as Array<Json>;
    expect(events.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(events)).not.toContain("secret-looking");
    const usage = w.files.db.prepare("SELECT org_id, metric, resource_id FROM metering_usage_records WHERE metric = 'mcp_calls' ORDER BY rowid").all() as Array<Json>;
    expect(usage.map((u) => [u.org_id, u.resource_id])).toEqual([
      [toPublic("org", ORG_A), "comment_add"],
      [toPublic("org", ORG_B), "doc_get"],
      [toPublic("org", ORG_A), "drive_search"],
    ]);
  });
});


/** A jobs-worker double: its /health names the runners, POST /jobs records the job and finishes it at once. */
function fakeJobs(runners: string[], answer: (body: Json) => Json = () => ({ status: "succeeded", result: { documents: [], files: [{ name: "result.json" }] } })) {
  const created: Array<{ path: string; body: Json; actor: string | null }> = [];
  const jobs = new Map<string, Json>();
  const fetcher = {
    async fetch(input: string | Request, init?: RequestInit) {
      const req = input instanceof Request ? input : new Request(input, init);
      const url = new URL(req.url);
      if (url.pathname === "/health") return Response.json({ data: { ok: true, runners } });
      if (req.method === "POST" && url.pathname.endsWith("/jobs")) {
        const body = (await req.json()) as Json;
        const id = `job_${String(created.length + 1).padStart(32, "0")}`;
        created.push({ path: url.pathname, body, actor: req.headers.get("x-actor-subject-id") });
        jobs.set(id, { id, app: body.app, operation: body.operation, ...answer(body) });
        return Response.json({ data: { job: { id, status: "queued" } } }, { status: 202 });
      }
      const m = url.pathname.match(/\/jobs\/(job_[0-9a-f]{32})(\/files\/result\.json)?$/);
      if (m && jobs.has(m[1]!)) return m[2] ? Response.json({ bytes: 42, lines: 3 }) : Response.json({ data: { job: jobs.get(m[1]!) } });
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    },
  };
  return { fetcher: fetcher as unknown as Fetcher, created };
}

const SAMPLE_MANIFEST = {
  manifestVersion: 1,
  id: "sample",
  name: "Sample",
  fruit: { icon: "🍐", color: "#84cc16" },
  fileTypes: [{ mime: "text/plain", extensions: ["txt"], opens: true, preview: "text" }],
  routes: { editor: "https://x-{env}.dev/edit?doc={docId}", pages: [] },
  bindings: { runner: "fruit-core-stub-runner-worker-{env}" },
  tools: { catalog: "https://x-{env}.dev/tools.json", executors: ["cloud"] },
  jobs: { operations: [{ name: "tool", inputs: { min: 1, max: 1 }, outputs: ["files", "version", "document"] }] },
};
const SAMPLE_CATALOG = {
  catalogVersion: 1,
  app: "sample",
  tools: [
    { name: "sample_byte_count", readOnly: true, description: "Count a stored document's bytes and lines.", inputSchema: { type: "object", properties: {} } },
    { name: "sample_stamp", readOnly: false, description: "Append a stamp line, saving a new version.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  ],
};

async function registerSample(w: McpWorld, opts: { catalog?: boolean; manifest?: Json; id?: string } = {}) {
  const repo = createAppsRepository(createSqlExecutor(w.env.PLATFORM_DB!));
  const id = opts.id ?? "sample";
  const manifest = { ...SAMPLE_MANIFEST, id, ...(opts.manifest ?? {}) };
  await repo.registerApp({ id, name: id, manifest, manifestHash: id, contractsVersion: "0.4.0", status: "available", registeredBy: "test", fileTypes: [], now: new Date() });
  if (opts.catalog !== false) await repo.putToolCatalog({ appId: id, catalog: { ...SAMPLE_CATALOG, app: id }, catalogHash: id, toolCount: 2, registeredBy: "test", now: new Date() });
  return repo;
}

describe("app tools through the registry (FC5)", () => {
  beforeEach(() => resetCatalogCaches());

  it("tool_search lists the drive's tools and every available app's catalog, with app and executors", async () => {
    const w = setup();
    w.env.JOBS_WORKER = fakeJobs(["RUNNER_SAMPLE"]).fetcher;
    await registerSample(w);
    const all = (await w.call(KEY_A, "tool_search", {})).structuredContent;
    const keys = all.tools.map((t: Json) => `${t.app}:${t.name}`);
    expect(keys).toContain("drive:drive_search");
    expect(keys).not.toContain("drive:tool_call");
    expect(all.tools.find((t: Json) => t.name === "sample_stamp")).toEqual({ app: "sample", name: "sample_stamp", readOnly: false, executors: ["cloud"] });
    expect(all.tools.find((t: Json) => t.name === "doc_get")).toMatchObject({ app: "drive", executors: ["core"], readOnly: true });
    expect(all.count).toBe(all.tools.length);
    const found = (await w.call(KEY_A, "tool_search", { query: "stamp line" })).structuredContent.tools;
    expect(found[0]).toMatchObject({ app: "sample", name: "sample_stamp", inputSchema: { required: ["text"] } });
    expect((await w.call(KEY_A, "tool_search", { app: "sample" })).structuredContent.count).toBe(2);
  });

  it("offers an app's tools only where they can run: catalog uploaded, runner bound, app on in the org", async () => {
    const w = setup();
    const jobs = fakeJobs([]);
    w.env.JOBS_WORKER = jobs.fetcher;
    const repo = await registerSample(w, { catalog: false });
    const appTools = async (key: string) => ((await w.call(key, "tool_search", {})).structuredContent.tools as Json[]).filter((t) => t.app !== "drive");
    expect(await appTools(KEY_A)).toEqual([]); // no catalog yet
    await repo.putToolCatalog({ appId: "sample", catalog: SAMPLE_CATALOG, catalogHash: "h", toolCount: 2, registeredBy: "test", now: new Date() });
    resetCatalogCaches();
    expect(await appTools(KEY_A)).toEqual([]); // jobs-worker has no RUNNER_SAMPLE
    w.env.JOBS_WORKER = fakeJobs(["RUNNER_SAMPLE"]).fetcher;
    resetCatalogCaches();
    expect(await appTools(KEY_A)).toHaveLength(2);
    await repo.setOrgApp({ orgId: ORG_A, appId: "sample", enabled: false, updatedBy: "test", now: new Date() });
    expect(await appTools(KEY_A)).toEqual([]); // org choices are read on every call
    expect(await appTools(KEY_B)).toHaveLength(2); // another org still has it
    // A session-only app (FC7's relay) is listed, but tool_call cannot run it here yet.
    await registerSample(w, { id: "draw", manifest: { tools: { catalog: "https://x-{env}.dev/t.json", executors: ["session"] }, jobs: undefined, bindings: {} } });
    resetCatalogCaches();
    const draw = (await appTools(KEY_B)).filter((t) => t.app === "draw");
    expect(draw.map((t) => t.executors)).toEqual([["session"], ["session"]]);
    const doc = await upload(w, "Draft.pdf", 1);
    expect((await w.call(KEY_A, "tool_call", { documentId: doc, app: "draw", name: "sample_stamp", arguments: { text: "x" } })).structuredContent.error.code).toBe("session_required");
  });

  it("tool_call runs an app tool as the app's tool job, as the principal, and returns a read-only tool's result", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w);
    const doc = await upload(w, "Draft.pdf", 1);
    const counted = (await w.call(KEY_A, "tool_call", { documentId: doc, name: "sample_byte_count" })).structuredContent;
    expect(counted).toMatchObject({ app: "sample", tool: "sample_byte_count", job: { status: "succeeded" }, result: { bytes: 42 } });
    expect(jobs.created[0]).toEqual({ path: `${A}/jobs`, body: { app: "sample", operation: "tool", documentIds: [doc], options: { tool: "sample_byte_count", args: {} }, output: "files" }, actor: SP_A });
    // Pagewell's argument names still work; a writing tool saves a version unless asked for a document.
    await w.call(KEY_A, "tool_call", { documentId: doc, tool: "sample_stamp", args: { text: "hi" } });
    expect(jobs.created[1]!.body).toMatchObject({ options: { tool: "sample_stamp", args: { text: "hi" } }, output: "version" });
    await w.call(KEY_A, "tool_call", { documentId: doc, name: "sample_stamp", arguments: { text: "hi" }, output: "document" });
    expect(jobs.created[2]!.body.output).toBe("document");

    const code = async (args: Json) => (await w.call(KEY_A, "tool_call", { documentId: doc, ...args })).structuredContent.error?.code;
    expect(await code({ name: "nope" })).toBe("invalid_arguments");
    expect(await code({ name: "doc_get" })).toBe("invalid_arguments");
    expect(await code({ name: "sample_byte_count", output: "version" })).toBe("invalid_arguments");
    expect(await code({ name: "sample_stamp", arguments: [1] })).toBe("invalid_arguments");
    expect(await code({ name: "sample_stamp", app: "other" })).toBe("invalid_arguments");
    expect(jobs.created).toHaveLength(3);
  });

  it("asks which app when two apps share a tool name, and audits the app tool by name only", async () => {
    const w = setup();
    w.env.JOBS_WORKER = fakeJobs(["RUNNER_SAMPLE", "RUNNER_TWIN"]).fetcher;
    await registerSample(w);
    await registerSample(w, { id: "twin", manifest: { bindings: { runner: "fruit-core-twin-{env}" } } });
    const doc = await upload(w, "Draft.pdf", 1);
    const both = await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count" });
    expect(both.structuredContent.error.code).toBe("invalid_arguments");
    expect(both.structuredContent.error.message ?? both.content[0]!.text).toMatch(/sample, twin/);
    expect((await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, app: "twin", name: "sample_byte_count" })).structuredContent.app).toBe("twin");
    const audit = w.files.db.prepare("SELECT description FROM events_audit_entries WHERE category = 'mcp' ORDER BY rowid DESC LIMIT 1").get() as Json;
    expect(audit.description).toBe('Agent "Claude" called tool_call (twin:sample_byte_count)');
    const event = w.files.db.prepare("SELECT payload FROM events_event_log WHERE type = 'agent.tool_called' ORDER BY rowid DESC LIMIT 1").get() as Json;
    expect(JSON.parse(event.payload)).toMatchObject({ actor: "agent:Claude", appTool: { app: "twin", name: "sample_byte_count" } });
  });

  it("another org's key cannot run a tool on this org's document", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w);
    const doc = await upload(w, "Draft.pdf", 1);
    await w.call(KEY_B, "tool_call", { documentId: doc, name: "sample_byte_count" });
    // The job is asked for in the caller's own org, where the document does not exist (jobs-worker answers not_found).
    expect(jobs.created[0]!.path).toBe(`/v1/organizations/${toPublic("org", ORG_B)}/jobs`);
  });
});

describe("the live-session relay (FC7)", () => {
  beforeEach(() => resetCatalogCaches());

  /** Alice opens the document in a tab that registers the sample's tools and answers each call with `reply`. */
  async function aliceTab(w: McpWorld, doc: string, reply: (call: Json) => Json, tools = ["sample_stamp", "sample_byte_count"]) {
    const t = await w.review.request("POST", `${A}/documents/${doc}/room/ticket`, { user: ALICE, email: "alice@example.com" });
    const docUuid = (await import("@review-worker/ids")).fromPublic("doc", doc)!;
    const tab = (await w.review.connect(ORG_A, docUuid, ((await t.json()) as Json).data.ticket))!;
    const { room } = w.review.room(ORG_A, docUuid);
    await room.webSocketMessage(tab.socket as unknown as WebSocket, JSON.stringify({ type: "session.register", app: "sample", tools }));
    const calls: Json[] = [];
    const timer = setInterval(() => {
      for (const e of tab.socket.sent.filter((x) => x.type === "session.call" && !calls.includes(x))) {
        calls.push(e);
        void room.webSocketMessage(tab.socket as unknown as WebSocket, JSON.stringify({ type: "session.result", callId: e.callId, ...reply(e) }));
      }
    }, 5);
    return { calls, stop: () => clearInterval(timer), tab, room };
  }
  const both = { tools: { catalog: "https://x-{env}.dev/tools.json", executors: ["cloud", "session"] } };
  const sessionOnly = { tools: { catalog: "https://x-{env}.dev/tools.json", executors: ["session"] }, jobs: undefined, bindings: {} };

  it("target session runs the tool in the person's own open tab, with its arguments, and returns the tab's answer", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w, { manifest: both });
    const doc = await upload(w, "Draft.pdf", 1);
    expect((await w.call(OAUTH_ALICE, "tool_search", { app: "sample" })).structuredContent.tools[0].executors).toEqual(["cloud", "session"]);
    const tab = await aliceTab(w, doc, (c) => ({ ok: true, result: { stamped: c.args, undo: true } }));
    try {
      const r = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_stamp", arguments: { text: "hi" }, target: "session" })).structuredContent;
      expect(r).toEqual({ app: "sample", tool: "sample_stamp", executor: "session", result: { stamped: { text: "hi" }, undo: true } });
      expect(tab.calls).toHaveLength(1);
      expect(tab.calls[0]).toMatchObject({ app: "sample", tool: "sample_stamp", args: { text: "hi" } });
      // auto prefers the open tab.
      const auto = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count" })).structuredContent;
      expect(auto.executor).toBe("session");
      expect(jobs.created).toHaveLength(0);
      // cloud skips it.
      expect((await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count", target: "cloud" })).structuredContent.executor).toBe("cloud");
      expect(jobs.created).toHaveLength(1);
    } finally {
      tab.stop();
    }
  });

  it("with no tab open, auto runs in the cloud and session says to open the document", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w, { manifest: both });
    const doc = await upload(w, "Draft.pdf", 1);
    const auto = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count" })).structuredContent;
    expect(auto).toMatchObject({ executor: "cloud", result: { bytes: 42 } });
    const session = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count", target: "session" })).structuredContent;
    expect(session.error.code).toBe("session_required");
    // An API key's principal is not a person: no sessions, so auto is the cloud.
    expect((await w.call(KEY_A, "tool_call", { documentId: doc, name: "sample_byte_count" })).structuredContent.executor).toBe("cloud");
  });

  it("never reaches someone else's tab", async () => {
    const w = setup();
    w.env.JOBS_WORKER = fakeJobs([]).fetcher;
    await registerSample(w, { manifest: sessionOnly });
    const doc = await upload(w, "Draft.pdf", 1);
    const tab = await aliceTab(w, doc, () => ({ ok: true, result: 1 }));
    try {
      // The API key's principal (another subject in the same org) finds no session of its own.
      expect((await w.call(KEY_A, "tool_call", { documentId: doc, name: "sample_byte_count" })).structuredContent.error.code).toBe("session_required");
      expect(tab.calls).toHaveLength(0);
    } finally {
      tab.stop();
    }
  });

  it("checks the arguments against the tool's schema before anything runs", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w, { manifest: both });
    const doc = await upload(w, "Draft.pdf", 1);
    const tab = await aliceTab(w, doc, () => ({ ok: true, result: 1 }));
    try {
      for (const bad of [{}, { text: 7 }]) {
        const r = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_stamp", arguments: bad })).structuredContent;
        expect(r.error.code).toBe("invalid_arguments");
      }
      expect(tab.calls).toHaveLength(0);
      expect(jobs.created).toHaveLength(0);
    } finally {
      tab.stop();
    }
  });

  it("a tab's refusal or failure is the answer: auto does not run it again in the cloud", async () => {
    const w = setup();
    const jobs = fakeJobs(["RUNNER_SAMPLE"]);
    w.env.JOBS_WORKER = jobs.fetcher;
    await registerSample(w, { manifest: both });
    const doc = await upload(w, "Draft.pdf", 1);
    const tab = await aliceTab(w, doc, () => ({ ok: false, error: { code: "declined", message: "Alice said no" } }));
    try {
      const r = (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_stamp", arguments: { text: "x" } })).structuredContent;
      expect(r.error.code).toBe("declined");
      expect(jobs.created).toHaveLength(0);
    } finally {
      tab.stop();
    }
  });

  it("target cloud or session must be one the tool has", async () => {
    const w = setup();
    w.env.JOBS_WORKER = fakeJobs(["RUNNER_SAMPLE"]).fetcher;
    await registerSample(w);
    const doc = await upload(w, "Draft.pdf", 1);
    const code = async (target: string) => (await w.call(OAUTH_ALICE, "tool_call", { documentId: doc, name: "sample_byte_count", target })).structuredContent.error?.code;
    expect(await code("session")).toBe("invalid_arguments");
    expect(await code("anywhere")).toBe("invalid_arguments");
  });
});
