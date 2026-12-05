// @fruit/app-sdk — server helpers for Fruit.work app workers.
//
// An app worker (fruit-pdf's pdf-app-worker first) is reached through core's
// edge at /v1/apps/<id>/* and calls core back over service bindings. These
// helpers keep that wire consistent with @fruit/contracts: the error envelope,
// the bearer forms core accepts, and JSON calls over a binding.
import type { ErrorResponse } from "@fruit/contracts/errors";

/** Prefix of an app-scoped token minted by core for one org, one app (FC6). */
export const APP_TOKEN_PREFIX = "fwa_";

/** A Cloudflare service binding, or anything with the same fetch shape. */
export interface Binding {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

/** The bearer token on a request, or null. */
export function readBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/** True when a token has the app-token shape (it is not proof it is valid). */
export function isAppToken(token: string | null | undefined): token is string {
  return typeof token === "string" && token.startsWith(APP_TOKEN_PREFIX) && token.length > APP_TOKEN_PREFIX.length;
}

/** An error that carries core's error envelope. */
export class CoreCallError extends Error {
  constructor(
    readonly status: number,
    readonly body: ErrorResponse,
  ) {
    super(`${body.error}: ${body.message}`);
    this.name = "CoreCallError";
  }
}

/** The JSON response core sends for an error. */
export function errorResponse(status: number, error: string, message: string, requestId?: string): Response {
  const body: ErrorResponse = requestId ? { error, message, requestId } : { error, message };
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * Call a core worker over its service binding and parse the JSON reply.
 * The host part of the URL is ignored by a binding; the path is what routes.
 * Throws CoreCallError with core's envelope on a non-2xx reply.
 */
export async function callBinding<T>(binding: Binding, path: string, options: CallOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", ...options.headers };
  const init: RequestInit = { method: options.method ?? (options.body === undefined ? "GET" : "POST"), headers };
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  const response = await binding.fetch(new Request(new URL(path, "https://core.internal").toString(), init));
  const text = await response.text();
  const parsed: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const envelope =
      parsed && typeof parsed === "object" && "error" in parsed && "message" in parsed
        ? (parsed as ErrorResponse)
        : { error: "internal_error", message: `core replied ${response.status}` };
    throw new CoreCallError(response.status, envelope);
  }
  return parsed as T;
}
