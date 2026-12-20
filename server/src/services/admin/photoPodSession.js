// The rented GPU pod of the running photo job (one at a time, like the jobs). See runpodPodClient.js for the four
// ways a pod is stopped. State shown to admins lives in photo_jobs.params.pod; the pod's token lives in memory only
// (after a restart every photo pod is terminated anyway).
//
// Cost: RunPod bills the pod by the second. Each finished image is charged the pod time since the previous charge
// (so the first one also carries the start-up), and when the pod stops, the time left over is added to the job's
// most recently finished article. The job total and the budget cap therefore see the real pod bill.
import { db } from '../../db.js';
import { getConfig } from '../../config.js';
import { logger } from '../../logger.js';
import { unwrap } from '../../utils/errors.js';
import {
  DEFAULT_SECONDS_PER_IMAGE,
  POD_ENDPOINT,
  STARTUP_MINUTES,
  PodError,
  createPod,
  getPod,
  listOurPods,
  newPodToken,
  podConfigured,
  podHealth,
  terminatePod,
} from '../runpodPodClient.js';

const READY_TIMEOUT_MS = 40 * 60_000;
const POLL_MS = 10_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (n) => Math.round(n * 1e6) / 1e6;

/** @type {null | { jobId: string, podId: string, token: string, gpu: string, cloud: string, costHr: number,
 *   createdAt: number, lastCharged: number, maxMinutes: number }} */
let session = null;
/** Pods whose terminate call failed: tried again by every sweep. */
const toTerminate = new Set();
/** True while a create call is out: the sweep waits (the new pod is not in `session` yet). */
let creating = false;

export const activePod = () => session;

async function saveState(jobId, patch) {
  const row = unwrap(await db().from('photo_jobs').select('params').eq('id', jobId).maybeSingle());
  if (!row) return;
  const params = { ...(row.params ?? {}), pod: { ...(row.params?.pod ?? {}), ...patch } };
  unwrap(await db().from('photo_jobs').update({ params }).eq('id', jobId));
}

/** Average seconds per image of earlier pod jobs (the worker's own timing), else the default. */
export async function secondsPerImage() {
  const rows = unwrap(
    await db()
      .from('ai_call_log')
      .select('latency_ms')
      .eq('model', `runpod:${POD_ENDPOINT}`)
      .eq('success', true)
      .is('error_code', null)
      .order('created_at', { ascending: false })
      .limit(50),
  );
  const ms = (rows ?? []).map((r) => Number(r.latency_ms)).filter((n) => n > 0);
  if (ms.length < 5) return DEFAULT_SECONDS_PER_IMAGE;
  return Math.max(1, ms.reduce((a, b) => a + b, 0) / ms.length / 1000);
}

/** How long the pod may live: start-up + the job's images with room to spare, never over RUNPOD_POD_MAX_HOURS. */
export function podMinutes(images, secsPerImage) {
  const want = STARTUP_MINUTES * 2 + (images * secsPerImage * 1.5) / 60 + 15;
  return Math.max(30, Math.min(getConfig().RUNPOD_POD_MAX_HOURS * 60, Math.ceil(want)));
}

/** Plain words for the admin when a pod cannot start or stops. */
export function podReason(err) {
  if (!(err instanceof PodError)) return `Rented GPU: ${String(err?.message ?? err).slice(0, 180)}`;
  if (err.code === 'NO_KEY') return 'Rented GPU: set RUNPOD_API_KEY (or RUNPOD_POD_API_KEY) in server/.env';
  if (err.status === 401) return 'Rented GPU: RunPod refused the pod key (401)';
  if (err.status === 403)
    return 'Rented GPU: the key needs the scopes pods:read, pods:write and catalog:read (403)';
  if (err.status === 402) return 'Rented GPU: RunPod balance is too low (402)';
  if (err.status === 409) return `Rented GPU: RunPod limit reached (${err.code ?? '409'})`;
  return `Rented GPU: ${err.message}`.slice(0, 200);
}

async function jobRunning(jobId) {
  const j = unwrap(await db().from('photo_jobs').select('status').eq('id', jobId).maybeSingle());
  return j?.status === 'running';
}

/**
 * Rent a pod for the job and wait until its model is loaded. Throws PodError (the caller pauses the job and calls
 * stopPod). Returns at once when this job's pod is already up.
 */
export async function startPodForJob(job, pendingImages) {
  if (session?.jobId === job.id) return session;
  if (session) await stopPod('another job started');
  const secs = await secondsPerImage();
  const maxMinutes = podMinutes(pendingImages, secs);
  const token = newPodToken();
  creating = true;
  let pod;
  try {
    pod = await createPod({ jobId: job.id, token, maxMinutes });
  } finally {
    creating = false;
  }
  const now = Date.now();
  session = {
    jobId: job.id,
    podId: pod.id,
    token,
    gpu: pod.gpu,
    cloud: pod.cloud,
    costHr: pod.costHr,
    createdAt: now,
    lastCharged: now,
    maxMinutes,
  };
  logger.info({ jobId: job.id, podId: pod.id, gpu: pod.gpu, costHr: pod.costHr }, 'photo pod rented');
  await saveState(job.id, {
    id: pod.id,
    state: 'starting',
    stage: 'provisioning',
    gpu: pod.gpu,
    cloud: pod.cloud,
    cost_hr: pod.costHr,
    created_at: new Date(now).toISOString(),
    max_minutes: maxMinutes,
    stopped_at: null,
    reason: null,
  });

  const deadline = now + READY_TIMEOUT_MS;
  let stage = 'provisioning';
  let checks = 0;
  for (;;) {
    await sleep(POLL_MS);
    if (session?.podId !== pod.id) throw new PodError('the pod was stopped while starting');
    if (!(await jobRunning(job.id)))
      throw new PodError('the job was paused or cancelled while the GPU started');
    if (Date.now() > deadline) throw new PodError('the GPU was not ready after 40 minutes');
    const h = await podHealth(pod.id, token);
    if (h?.ready) {
      await saveState(job.id, { state: 'ready', stage: 'ready', loaded_s: h.loaded_s ?? null });
      logger.info({ jobId: job.id, podId: pod.id, loadedS: h.loaded_s }, 'photo pod ready');
      return session;
    }
    if (h?.error) throw new PodError(`the model did not load: ${h.error}`.slice(0, 300));
    const nextStage = h?.stage ?? (checks > 2 ? 'installing' : 'provisioning');
    if (nextStage !== stage) {
      stage = nextStage;
      await saveState(job.id, { stage });
    }
    // Every minute: is the pod itself still alive? (Its start command may have failed and ended it.)
    if (++checks % 6 === 0) {
      try {
        const p = await getPod(pod.id);
        if (['EXITED', 'ERROR', 'TERMINATED'].includes(p?.status))
          throw new PodError(`the pod ended while starting (${p.status})`, { gone: true });
      } catch (err) {
        if (err instanceof PodError && (err.gone || err.status === 404))
          throw new PodError(err.gone ? err.message : 'the pod ended while starting', { gone: true });
        // other errors: the RunPod API is having a moment; the health check decides
      }
    }
  }
}

/** The pod time since the last charge (USD), for one finished image; moves the clock. */
export function chargePodTime() {
  if (!session) return 0;
  const now = Date.now();
  const cost = (session.costHr * (now - session.lastCharged)) / 3_600_000;
  session.lastCharged = now;
  return usd(cost);
}

/** Is the job's pod still running at RunPod? (After a failed request: a dead pod pauses the job.) */
export async function podAlive() {
  if (!session) return false;
  try {
    const p = await getPod(session.podId);
    return p?.status === 'RUNNING';
  } catch (err) {
    if (err instanceof PodError && err.status === 404) return false;
    return true; // the API itself failed: do not stop work on a guess
  }
}

async function addCostToJob(jobId, amount) {
  if (!(amount > 0)) return;
  const item = unwrap(
    await db()
      .from('photo_job_items')
      .select('id, cost_usd')
      .eq('job_id', jobId)
      .order('finished_at', { ascending: false, nullsFirst: false })
      .order('position')
      .limit(1)
      .maybeSingle(),
  );
  if (!item) return;
  unwrap(
    await db()
      .from('photo_job_items')
      .update({ cost_usd: usd(Number(item.cost_usd ?? 0) + amount) })
      .eq('id', item.id),
  );
}

/** Terminate the pod (if any) and book the pod time not charged to an image yet. Never throws. */
export async function stopPod(reason) {
  if (!session) return;
  const s = session;
  session = null;
  try {
    await terminatePod(s.podId);
  } catch (err) {
    toTerminate.add(s.podId);
    logger.error({ err: err.message, podId: s.podId }, 'photo pod terminate failed: the sweep tries again');
  }
  const now = Date.now();
  const tail = usd((s.costHr * (now - s.lastCharged)) / 3_600_000);
  const total = usd((s.costHr * (now - s.createdAt)) / 3_600_000);
  try {
    await addCostToJob(s.jobId, tail);
    const { error } = await db()
      .from('ai_call_log')
      .insert({
        user_id: null,
        purpose: 'image',
        model: `runpod:${POD_ENDPOINT}`,
        prompt_version: null,
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        est_cost_usd: tail,
        latency_ms: now - s.lastCharged,
        success: true,
        error_code: 'pod_time', // start-up / idle time not charged to an image (left out of seconds per image)
      });
    if (error) logger.warn({ err: error.message }, 'ai_call_log insert failed (pod time)');
    await saveState(s.jobId, {
      state: 'stopped',
      stage: 'stopped',
      stopped_at: new Date(now).toISOString(),
      total_usd: total,
      minutes: Math.round((now - s.createdAt) / 600) / 100,
      reason: String(reason ?? '').slice(0, 160),
    });
    unwrap(await db().rpc('photo_job_refresh', { p_job: s.jobId }));
  } catch (err) {
    logger.error({ err: err.message, jobId: s.jobId }, 'photo pod bookkeeping failed');
  }
  logger.info({ jobId: s.jobId, podId: s.podId, totalUsd: total, reason }, 'photo pod stopped');
}

/**
 * Terminate every photo pod that is not the running job's pod (orphans from a restart, a timed-out create call,
 * or a failed terminate). Runs at start-up and every few minutes. Never throws.
 */
export async function sweepPods() {
  if (!podConfigured() || creating) return 0;
  let n = 0;
  try {
    for (const id of [...toTerminate]) {
      await terminatePod(id);
      toTerminate.delete(id);
      n += 1;
    }
    for (const p of await listOurPods()) {
      if (p.id === session?.podId || creating) continue;
      // A pod made in the last 3 minutes may belong to a create call still on its way back: next sweep.
      const age = Date.now() - Date.parse(p.createdAt ?? '');
      if (Number.isFinite(age) && age < 3 * 60_000) continue;
      await terminatePod(p.id);
      n += 1;
      logger.warn({ podId: p.id, name: p.name, status: p.status }, 'photo pod swept (not the running job)');
    }
    // The running pod past its own time limit (RunPod's stopAt should already have stopped it).
    if (session && Date.now() - session.createdAt > (session.maxMinutes + 5) * 60_000) {
      await stopPod('time limit reached');
      n += 1;
    }
  } catch (err) {
    // A key without the pod permissions cannot have made pods: nothing to sweep, no warning every 5 minutes.
    if (err.status === 401 || err.status === 403)
      logger.debug({ err: err.message }, 'photo pod sweep: no access');
    else logger.warn({ err: err.message }, 'photo pod sweep failed');
  }
  return n;
}
