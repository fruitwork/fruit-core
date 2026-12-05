import { createEventsRepository } from "@saas/db/events";
import { createMeteringRepository } from "@saas/db/metering";
import type { SqlExecutor } from "@saas/db/d1";
import type { Principal } from "./auth.js";
import { fromPublic, randomUuid } from "./ids.js";

// Every tool call is audited (agent.tool_called, category "mcp") and metered (mcp_calls). The
// record names the tool, the client and the outcome, and the documents it was about, never the
// arguments' text (comments, messages, emails stay out of the log).

export interface CallRecord {
  tool: string;
  ok: boolean;
  code: string | null;
  documentIds: string[];
  requestId: string;
  callKey: string;
  now: Date;
  /** For tool_call: the app tool it named (FC5). */
  appTool?: { app: string | null; name: string } | null;
}

export async function recordCall(executor: SqlExecutor | null, principal: Principal, call: CallRecord): Promise<void> {
  if (!executor) return;
  const doc = call.documentIds.map((d) => fromPublic("doc", d)).find(Boolean) ?? null;
  const description = `${principal.client === "api-key" ? "An API key" : `Agent "${principal.client}"`} called ${call.appTool ? `${call.tool} (${call.appTool.app ? `${call.appTool.app}:` : ""}${call.appTool.name})` : call.tool}${call.ok ? "" : ` (${call.code ?? "failed"})`}`;
  try {
    await createEventsRepository(executor).appendEventWithAudit({
      event: {
        id: randomUuid(),
        type: "agent.tool_called",
        version: 1,
        source: "mcp-worker",
        occurredAt: call.now,
        actorType: principal.subjectType,
        actorId: principal.subjectId,
        orgId: principal.orgId,
        subjectKind: doc ? "document" : "organization",
        subjectId: doc ?? principal.orgId,
        requestId: call.requestId,
        payload: {
          tool: call.tool,
          // The design's actor label (FC5): which agent acted, beside the principal it acted as.
          actor: `agent:${principal.client}`,
          client: principal.client,
          via: principal.via,
          ok: call.ok,
          code: call.code,
          documentIds: call.documentIds,
          ...(call.appTool ? { appTool: call.appTool } : {}),
        },
      },
      audit: { id: randomUuid(), category: "mcp", description },
    });
  } catch {
    console.warn(JSON.stringify({ level: "warn", msg: "mcp audit write failed", tool: call.tool, requestId: call.requestId }));
  }
  try {
    await createMeteringRepository(executor).recordUsage({
      id: randomUuid(),
      orgId: principal.orgPublic,
      metric: "mcp_calls",
      quantity: 1,
      idempotencyKey: `mcp:${call.callKey}`,
      recordedAt: call.now,
      resourceId: call.tool,
      metadata: { tool: call.tool, ok: call.ok, via: principal.via },
    });
  } catch {
    console.warn(JSON.stringify({ level: "warn", msg: "mcp metering write failed", tool: call.tool, requestId: call.requestId }));
  }
}
