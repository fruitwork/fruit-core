import { JOB_FILES_TTL_HOURS } from "@fruit/contracts/jobs";
import { RUNNER_TEXT_OUTPUT } from "@fruit/contracts/runner";
import type { EventsRepository } from "@saas/db/events";
import type { Job, JobResult, JobsRepository } from "@saas/db/jobs";
import type { Uuid } from "@saas/db/ids";
import { r2Key } from "@saas/shared/r2-keys";
import { DriveError, type Drive } from "./drive.js";
import type { JobLimits } from "./limits.js";
import { fromPublic, toPublic } from "./ids.js";
import { RunnerError, type Runner } from "./runner.js";
import { audit } from "./audit.js";
import type { JobCredits } from "./credits.js";

// One job, start to finish: take it (queued → running, once), read its inputs from the drive
// as the person who asked, run the operation in the app's runner, and put the result where it
// goes (the next version, new documents, or result files kept a day), then record how it ended.
// A runner that could not be reached is worth another attempt; anything else ends the job.
// Nothing here knows what an operation does: the app's manifest and runner own that (FC4).

export interface ExecuteDeps {
  repo: JobsRepository;
  events: EventsRepository | null;
  bucket: R2Bucket | null;
  /** The job's app's runner, or null when it is not bound here. */
  runner: (job: Job) => Runner | null;
  /** The drive, acting as the job's creator. */
  drive: (job: Job) => Drive;
  limits: (job: Job) => Promise<JobLimits>;
  /** Credits (FC8): settle a succeeded job by its runner time, release one that failed. */
  credits?: Pick<JobCredits, "settle" | "release">;
  requestId: string;
  now: () => Date;
}

export type Outcome = "done" | "retry" | "skipped";

const MAX_NAME = 240;

/** Names for the documents a job makes: `<first input> (<operation>)`, numbered when several. */
export function documentName(job: Pick<Job, "operation">, firstName: string, outputName: string, i: number, count: number): string {
  const dot = firstName.lastIndexOf(".");
  const stem = dot > 0 ? firstName.slice(0, dot) : firstName;
  const outDot = outputName.lastIndexOf(".");
  const ext = outDot > 0 ? outputName.slice(outDot) : dot > 0 ? firstName.slice(dot) : "";
  const label = count > 1 ? `${job.operation}, ${i + 1} of ${count}` : job.operation;
  const name = `${stem} (${label})`;
  return (name.length + ext.length > MAX_NAME ? name.slice(0, MAX_NAME - ext.length - 1) + "…" : name) + ext;
}

export async function runJob(deps: ExecuteDeps, orgId: Uuid, jobId: Uuid): Promise<Outcome> {
  const started = await deps.repo.start(orgId, jobId, deps.now());
  if (!started.ok) return "skipped"; // taken by another runner, canceled, or gone
  const job = started.value;
  const orgPublic = toPublic("org", orgId);
  const jobPublic = toPublic("job", jobId);
  const end = async (code: string, message: string): Promise<Outcome> => {
    await deps.repo.fail(orgId, jobId, code, message, deps.now());
    await deps.credits?.release(orgPublic, jobPublic, deps.now());
    await audit(deps, job, "job.failed", `${job.appId} ${job.operation} failed: ${message}`, { jobId: toPublic("job", jobId), code });
    return "done";
  };

  const runner = deps.runner(job);
  if (!runner) return end("runner_unavailable", "The app's runner is not available here");
  const drive = deps.drive(job);
  try {
    const firstDoc = toPublic("doc", job.inputs[0]!.docId);
    // Independent reads together (PW-106): the limits, the first document, every input's bytes.
    const [limits, meta, inputs] = await Promise.all([
      deps.limits(job),
      drive.document(firstDoc),
      Promise.all(job.inputs.map((input) => drive.content(toPublic("doc", input.docId), input.version))),
    ]);

    // Runner time is what a job is charged for (credits' runnerSecond).
    const ranFrom = deps.now().getTime();
    const { outputs, pages } = await runner.run(
      {
        app: job.appId,
        operation: job.operation,
        options: job.options,
        limits: { pages: limits.pagesPerJob, cpuSeconds: limits.cpuSecondsPerJob, memoryMb: limits.memoryMb, wallSeconds: limits.wallSeconds },
        job: toPublic("job", jobId),
        org: toPublic("org", orgId),
      },
      inputs,
    );
    const runnerSeconds = (deps.now().getTime() - ranFrom) / 1000;

    const result: JobResult = { documents: [], files: [] };
    let expiresAt: Date | null = null;
    if (job.outputMode === "version") {
      const out = outputs[0];
      if (!out) return end("runner_failed", "The runner returned nothing");
      const saved = await drive.saveVersion(firstDoc, job.inputs[0]!.version, out.bytes, out.type);
      result.documents.push({ docId: job.inputs[0]!.docId, version: saved.version });
    } else if (job.outputMode === "document") {
      if (outputs.length === 0) return end("runner_failed", "The runner returned nothing");
      for (const [i, out] of outputs.entries()) {
        // One upload key per job and output: a retry after a crash finds the document it made.
        const made = await drive.createDocument(documentName(job, meta.name, out.name, i, outputs.length), meta.folderId, out.bytes, out.type, `job:${jobId.replace(/-/g, "")}:${i}`);
        const id = fromPublic("doc", made.id);
        if (id) result.documents.push({ docId: id, version: made.version });
      }
    } else {
      if (!deps.bucket) return end("internal_error", "No place to keep the result files");
      expiresAt = new Date(deps.now().getTime() + JOB_FILES_TTL_HOURS * 3_600_000);
      for (const o of outputs) {
        const key = r2Key.jobFile(orgId, jobId, o.name);
        await deps.bucket.put(key, o.bytes, { httpMetadata: { contentType: o.type } });
        result.files.push({ name: o.name, type: o.type, size: o.bytes.byteLength, r2Key: key });
      }
      // A job asked to store its text (Ask on documents never opened in an editor): a text.json
      // output is kept on the version, as the person. The drive asks for write access, so a
      // reader cannot plant text others' answers would read; without it the job still succeeds.
      if (job.options.store === true) {
        const textOut = outputs.find((o) => o.name === RUNNER_TEXT_OUTPUT);
        const pageTexts = textOut ? textPages(textOut.bytes) : null;
        if (pageTexts) {
          try {
            await drive.putText(firstDoc, job.inputs[0]!.version, pageTexts);
            result.textStored = true;
          } catch (e) {
            if (!(e instanceof DriveError) || e.status >= 500) throw e;
            result.textStored = false;
          }
        }
      }
    }
    const done = await deps.repo.succeed(orgId, jobId, result, pages, deps.now(), expiresAt);
    if (!done.ok) return "done";
    await deps.credits?.settle(orgPublic, jobPublic, runnerSeconds, deps.now());
    await audit(deps, job, "job.succeeded", `${job.appId} ${job.operation} finished${pages ? ` (${pages} pages)` : ""}`, {
      jobId: toPublic("job", jobId),
      pages,
      documents: result.documents.map((d) => ({ id: toPublic("doc", d.docId), version: d.version })),
      files: result.files.map((f) => f.name),
    });
    return "done";
  } catch (e) {
    if (e instanceof RunnerError) {
      if (e.transient) {
        await deps.repo.requeue(orgId, jobId);
        return "retry";
      }
      return end(e.code, e.message);
    }
    if (e instanceof DriveError) {
      if (e.status === 404) return end("not_found", "The document is gone, or no longer shared with the person who asked");
      if (e.status === 409) return end("version_conflict", "The document changed while the job ran: run it again on the new version");
      if (e.status === 402) return end("quota_exceeded", e.message);
      if (e.status === 415 || e.status === 422) return end("invalid_output", `The drive refused the runner's output: ${e.message}`);
      if (e.status >= 500) {
        await deps.repo.requeue(orgId, jobId);
        return "retry";
      }
      return end(e.code, e.message);
    }
    return end("internal_error", "The job failed");
  }
}

/** A text.json report as the drive stores text: {page, text} per page. */
function textPages(bytes: Uint8Array): Array<{ page: number; text: string }> | null {
  try {
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as { pages?: Array<{ page?: unknown; text?: unknown }> };
    if (!Array.isArray(raw.pages)) return null;
    return raw.pages.filter((p) => Number.isInteger(p.page) && typeof p.text === "string").map((p) => ({ page: p.page as number, text: p.text as string }));
  } catch {
    return null;
  }
}
