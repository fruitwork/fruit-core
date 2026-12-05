import { createSqlExecutor } from "@saas/db/d1";
import { createJobsRepository } from "@saas/db/jobs";
import { createCreditsRepository } from "@saas/db/credits";
import { toPublic } from "./ids.js";
import type { Uuid } from "@saas/db/ids";
import { keyBelongsTo } from "@saas/shared/r2-keys";
import type { Env } from "./env.js";

// Housekeeping: a job running for longer than the longest run allowed lost its runner and is
// failed (its credits go back); result files past their day are removed; credits still held past
// their expiry (a job that never ended) go back. Counts only in the log.

const STALE_MINUTES = 20;

export async function sweep(env: Env, now: Date = new Date()): Promise<{ lost: number; filesRemoved: number; creditsReleased: number }> {
  if (!env.PLATFORM_DB) return { lost: 0, filesRemoved: 0, creditsReleased: 0 };
  const executor = createSqlExecutor(env.PLATFORM_DB as never);
  const repo = createJobsRepository(executor);
  const credits = createCreditsRepository(executor);
  const release = (orgId: string, ref: string) => credits.release({ orgId, ref, entryId: `cre_${crypto.randomUUID()}`, token: crypto.randomUUID(), now });
  let lost = 0;
  let filesRemoved = 0;
  let creditsReleased = 0;
  try {
    const stale = await repo.stale(new Date(now.getTime() - STALE_MINUTES * 60_000), 100);
    for (const j of stale.ok ? stale.value : []) {
      const r = await repo.fail(j.orgId as Uuid, j.id as Uuid, "runner_lost", "The job stopped answering; run it again", now);
      if (r.ok) {
        lost++;
        await release(toPublic("org", j.orgId), toPublic("job", j.id));
      }
    }
    const expired = await repo.expired(now, 100);
    for (const j of expired.ok ? expired.value : []) {
      const keys = (j.result?.files ?? []).map((f) => f.r2Key).filter((k) => keyBelongsTo(k, j.orgId));
      if (keys.length && env.FILES_BUCKET) await env.FILES_BUCKET.delete(keys);
      filesRemoved += keys.length;
      await repo.clearFiles(j.orgId as Uuid, j.id as Uuid);
    }
    const held = await credits.expired(now, 100);
    for (const r of held.ok ? held.value : []) if ((await release(r.orgId, r.ref)).ok) creditsReleased++;
  } finally {
    await executor.dispose();
  }
  return { lost, filesRemoved, creditsReleased };
}
