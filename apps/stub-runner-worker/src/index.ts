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
//
// Bound only by jobs-worker (RUNNER_SAMPLE); no route of its own.

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export default {
  fetch: serveRunner(async ({ operation, inputBytes, instance, limits }) => {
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
      case "fail":
        throw new RunnerFailure(422, "stub_refused", "The stub runner refuses this job on purpose");
      default:
        throw new RunnerFailure(422, "unknown_operation", `The stub runner has no ${operation}`);
    }
  }),
};
