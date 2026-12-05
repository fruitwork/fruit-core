import { RUNNER_TEXT_OUTPUT } from "@fruit/contracts/runner";
import { RunnerFailure, serveRunner } from "@fruit/app-sdk/runner";

// The sample app's runner (FC4), on stage only: what core's jobs suite runs against, so the
// generic jobs-worker is proven without fruit-pdf's container. It speaks the runner protocol
// through @fruit/app-sdk/runner, exactly as an app's runner does. Operations (the sample
// manifest's `jobs.operations`, tooling/e2e/fixtures/sample-app.json):
//
//   echo    1 input  → its bytes back (a new version, or a new document)
//   copies  1–5      → each input back as its own document
//   stats   1–50     → stats.json (sizes, digests, the warm instance) and text.json (for store)
//   fail    1        → refused with stub_refused (the job fails with that code)
//   tool    1        → the sample's tool catalog (FC5, tooling/e2e/fixtures/sample-tools.json):
//                      sample_byte_count → result.json; sample_stamp {text} → the input with a
//                      stamp line appended (a new version)
//
// Bound only by jobs-worker (RUNNER_SAMPLE); no route of its own.

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export default {
  fetch: serveRunner(async ({ operation, options, inputBytes, instance, limits }) => {
    switch (operation) {
      case "echo":
        return { outputs: [{ name: "result.pdf", type: "application/pdf", bytes: inputBytes[0]! }], pages: 1 };
      case "copies":
        return { outputs: inputBytes.map((bytes, i) => ({ name: `copy-${i + 1}.pdf`, type: "application/pdf", bytes })), pages: inputBytes.length };
      case "stats": {
        const inputs = await Promise.all(inputBytes.map(async (b) => ({ bytes: b.byteLength, sha256: hex(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>)) })));
        const enc = new TextEncoder();
        return {
          outputs: [
            { name: "stats.json", type: "application/json", bytes: enc.encode(JSON.stringify({ inputs, instance, limits })) },
            { name: RUNNER_TEXT_OUTPUT, type: "application/json", bytes: enc.encode(JSON.stringify({ pages: [{ page: 1, text: `stub runner stats: ${inputs.length} input(s)` }] })) },
          ],
          pages: inputBytes.length,
        };
      }
      case "tool": {
        const tool = (options as { tool?: unknown }).tool;
        const args = ((options as { args?: unknown }).args ?? {}) as Record<string, unknown>;
        const input = inputBytes[0]!;
        if (tool === "sample_byte_count") {
          let lines = 0;
          for (const b of input) if (b === 10) lines++;
          const result = { bytes: input.byteLength, lines, sha256: hex(await crypto.subtle.digest("SHA-256", input as Uint8Array<ArrayBuffer>)) };
          return { outputs: [{ name: "result.json", type: "application/json", bytes: new TextEncoder().encode(JSON.stringify(result)) }], pages: 1 };
        }
        if (tool === "sample_stamp") {
          const text = args.text;
          if (typeof text !== "string" || text.length < 1 || text.length > 80 || /[\r\n]/.test(text)) throw new RunnerFailure(422, "invalid_arguments", "text must be one line of 1 to 80 characters");
          const stamp = new TextEncoder().encode(`\n%fruit-sample-stamp: ${text}\n`);
          const out = new Uint8Array(input.byteLength + stamp.byteLength);
          out.set(input, 0);
          out.set(stamp, input.byteLength);
          return { outputs: [{ name: "result.pdf", type: "application/pdf", bytes: out }], pages: 1 };
        }
        throw new RunnerFailure(422, "unknown_tool", `The sample app has no tool ${String(tool)}`);
      }
      case "fail":
        throw new RunnerFailure(422, "stub_refused", "The stub runner refuses this job on purpose");
      default:
        throw new RunnerFailure(422, "unknown_operation", `The stub runner has no ${operation}`);
    }
  }),
};
