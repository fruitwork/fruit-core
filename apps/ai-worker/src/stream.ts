// Answers as server-sent events (PW-94, PW-96): shared by Ask and a space's questions.
import { ModelError } from "./model.js";

/**
 * An answer as server-sent events (PW-94): `delta` events carry the model's text as it is written
 * (with its raw [n] markers), then one `done` event carries the whole AskResponse, exactly as the
 * JSON route returns it; or one `error` event if the model stops midway (nothing is metered then).
 * Whether the client is still reading does not matter: a finished answer is always charged.
 * Anything refused before the first piece (a missing document, the quota) is the usual JSON error,
 * and an answer with nothing to stream (no text to search) is the usual JSON answer.
 */
export async function streamAnswer<T, R>(
  requestId: string,
  run: (onDelta: (text: string) => Promise<void>) => Promise<T>,
  finish: (out: T) => Promise<R>,
  failure: (e: unknown, requestId: string) => Response | Promise<Response>,
  json: (r: R, requestId: string) => Response,
  /** Called when the answer stops after its first piece (FC8: the credits hold goes back). */
  onStreamError?: () => Promise<void>,
): Promise<Response> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event: string, data: unknown) => writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  let started!: () => void;
  const firstPiece = new Promise<"streaming">((resolve) => (started = () => resolve("streaming")));
  // A delta's write never fails or holds up the answer: a client that stops reading or goes away
  // mid-answer still has it finished, charged and counted (FC10, OWASP), so dropping the connection
  // just before `done` is not a free answer. The pieces are small; unread ones are dropped.
  const running = run(async (text) => {
    started();
    void send("delta", { text }).catch(() => undefined);
  });
  const first = await Promise.race([running.then((out) => ({ out }), (error: unknown) => ({ error })), firstPiece]);
  if (first !== "streaming") {
    void writer.close().catch(() => undefined);
    if ("error" in first) return failure(first.error, requestId);
    try {
      return json(await finish(first.out), requestId);
    } catch (e) {
      return failure(e, requestId);
    }
  }
  void (async () => {
    try {
      const done = await finish(await running);
      // Charged and recorded above; only now is the last event written, and its failure is the client's.
      await send("done", done).catch(() => undefined);
    } catch (e) {
      await onStreamError?.().catch(() => undefined);
      const unavailable = e instanceof ModelError;
      if (!unavailable) console.error(JSON.stringify({ level: "error", msg: "streamed ask failed", requestId }));
      await send("error", { code: unavailable ? "ai_unavailable" : "internal_error", message: unavailable ? "The assistant stopped answering; try again shortly" : "Something went wrong" }).catch(() => undefined);
    } finally {
      await writer.close().catch(() => undefined);
    }
  })();
  return new Response(readable, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-request-id": requestId } });
}
