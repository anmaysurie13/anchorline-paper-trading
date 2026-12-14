import { q, audit } from "@/lib/db";
import { randomUUID } from "crypto";

/** Persistent lock + job_runs heartbeat + timeout. Never relies on in-memory state. */
export async function runJob(job: string, trigger: string, fn: () => Promise<unknown>, timeoutMs = 8 * 60_000) {
  const holder = randomUUID();
  const got = await q(
    `INSERT INTO job_locks(job,holder,expires_at) VALUES($1,$2,now()+($3||' milliseconds')::interval)
     ON CONFLICT (job) DO UPDATE SET holder=EXCLUDED.holder, expires_at=EXCLUDED.expires_at WHERE job_locks.expires_at < now()
     RETURNING job`, [job, holder, String(timeoutMs + 60_000)]);
  if (!got.length) {
    await q("INSERT INTO job_runs(job,status,trigger,finished_at,detail) VALUES($1,'skipped_locked',$2,now(),'{}')", [job, trigger]);
    return { status: "skipped_locked" };
  }
  const run = await q<{ id: number }>("INSERT INTO job_runs(job,status,trigger) VALUES($1,'running',$2) RETURNING id", [job, trigger]);
  const id = run[0].id;
  try {
    const detail = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs))]);
    await q("UPDATE job_runs SET status='ok', finished_at=now(), detail=$2 WHERE id=$1", [id, JSON.stringify(detail ?? {})]);
    return { status: "ok", detail };
  } catch (e) {
    const err = String((e as Error).stack || e).slice(0, 2000);
    await q("UPDATE job_runs SET status='error', finished_at=now(), error=$2 WHERE id=$1", [id, err]);
    await audit(job, "job_error", { err });
    return { status: "error", error: err };
  } finally {
    await q("DELETE FROM job_locks WHERE job=$1 AND holder=$2", [job, holder]);
  }
}
