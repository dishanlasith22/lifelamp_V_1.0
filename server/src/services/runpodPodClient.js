// Photo studio, rented GPU mode (admin decision, Dec 2026): a whole category (~800 photos) is made on ONE rented
// RunPod GPU pod, paid by the hour, instead of the per-image serverless endpoints (which stay as they are).
//
// The pod runs a small image server (POD_SERVER below: Flux Schnell with diffusers, one request at a time) on port
// 8000, reached through RunPod's public HTTPS proxy; every request needs the pod's own random token.
//
// A pod costs money every minute it runs, so it is stopped in four independent ways:
//   1. the worker terminates it when the job ends, pauses, is cancelled or fails (photoPodSession.js);
//   2. the pod's own watchdog exits after LL_IDLE_MIN minutes without work, after LL_MAX_MIN minutes in all, or a
//      few minutes after a failed start; with restarts NEVER + terminateOnExit RunPod then terminates the pod;
//   3. RunPod stops it at `stopAt` (the job's time limit) even if everything else is down;
//   4. a sweep in the worker terminates any "lifelamp-photo-" pod that does not belong to the running job
//      (at start-up and every few minutes).
// REST API v2 (https://api.runpod.io/v2): the key needs the scopes pods:read, pods:write and catalog:read
// (RUNPOD_POD_API_KEY, else the same RUNPOD_API_KEY once its permissions in the RunPod console include them).
import { randomBytes } from 'node:crypto';
import { getConfig } from '../config.js';

export const POD_ENDPOINT = 'pod-flux-schnell';
export const POD_NAME_PREFIX = 'lifelamp-photo-';
export const POD_IMAGE = 'pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime';
export const POD_PORT = 8000;
/** Seconds one 1024 × 768 Flux Schnell image takes on a 48 GB GPU (refined from real jobs when there are some). */
export const DEFAULT_SECONDS_PER_IMAGE = 5;
/** Pull the image, install the libraries, download the model (~34 GB) and load it. */
export const STARTUP_MINUTES = 12;
export const FALLBACK_HOURLY_USD = 0.5;

export const isPodEndpoint = (e) => e === POD_ENDPOINT;
const podKey = () => getConfig().RUNPOD_POD_API_KEY || getConfig().RUNPOD_API_KEY;
export const podConfigured = () => Boolean(podKey());

let accessCache = { at: 0, value: null };
/**
 * Can this key manage pods? One cheap GET /pods, cached for 2 minutes (so a key whose permissions were just
 * changed in the RunPod console is seen soon). { ok: true } or { ok: false, reason }.
 */
export async function podAccess() {
  if (!podConfigured()) return { ok: false, reason: 'no_key' };
  if (accessCache.value && Date.now() - accessCache.at < 120_000) return accessCache.value;
  let value;
  try {
    await rest('GET', '/pods');
    value = { ok: true };
  } catch (err) {
    value = {
      ok: false,
      reason: err.status === 401 || err.status === 403 ? 'no_permission' : 'unreachable',
      detail: String(err.message).slice(0, 200),
    };
  }
  accessCache = { at: Date.now(), value };
  return value;
}
export const podGpus = () => getConfig().RUNPOD_POD_GPUS;
export const newPodToken = () => randomBytes(24).toString('base64url');
export const podUrl = (podId) => `https://${podId}-${POD_PORT}.proxy.runpod.net`;

export class PodError extends Error {
  /** @param {string} message @param {{status?: number, retryable?: boolean, gone?: boolean, code?: string}} [o] */
  constructor(message, o = {}) {
    super(message);
    this.name = 'PodError';
    this.status = o.status ?? null;
    this.retryable = Boolean(o.retryable);
    this.gone = Boolean(o.gone);
    this.code = o.code ?? null;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rest(method, path, body, { timeoutMs = 30_000 } = {}) {
  const c = getConfig();
  const key = podKey();
  if (!key) throw new PodError('no RunPod key is set', { code: 'NO_KEY' });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${c.RUNPOD_REST_BASE.replace(/\/+$/, '')}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new PodError('RunPod API unreachable', { retryable: true });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const detail = String(json?.detail ?? json?.title ?? json?.error ?? text ?? '').slice(0, 300);
    throw new PodError(`RunPod ${res.status}: ${detail || res.statusText}`, {
      status: res.status,
      retryable: res.status === 429 || res.status >= 500,
      code: json?.code ?? null,
    });
  }
  return json;
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------
let priceCache = { at: 0, map: null };

const listOf = (j) => (Array.isArray(j) ? j : (j?.data ?? j?.items ?? j?.gpus ?? []));

/** Hourly price per GPU type ({ community, secure }, USD), from the catalog; cached for an hour. */
export async function gpuPrices() {
  if (priceCache.map && Date.now() - priceCache.at < 3_600_000) return priceCache.map;
  const map = {};
  try {
    for (const g of listOf(await rest('GET', '/catalog/gpus?product=POD'))) {
      const id = g?.id ?? g?.gpuId ?? g?.name;
      const p = g?.price ?? g?.prices ?? {};
      const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
      if (id) map[id] = { community: num(p.community), secure: num(p.secure) };
    }
  } catch {
    /* prices are only for the estimate and the order of tries; fall back below */
  }
  priceCache = { at: Date.now(), map };
  return map;
}

/** Candidates (GPU × cloud) cheapest first; a GPU without a known price keeps its place from RUNPOD_POD_GPUS. */
export async function podCandidates() {
  const prices = await gpuPrices();
  const out = [];
  podGpus().forEach((gpu, i) => {
    for (const cloud of ['COMMUNITY', 'SECURE']) {
      const usd = prices[gpu]?.[cloud.toLowerCase()] ?? null;
      out.push({ gpu, cloud, usd, order: i * 2 + (cloud === 'SECURE' ? 1 : 0) });
    }
  });
  return out.sort((a, b) => {
    if (a.usd != null && b.usd != null) return a.usd - b.usd;
    if (a.usd != null) return -1;
    if (b.usd != null) return 1;
    return a.order - b.order;
  });
}

/** The cheapest known hourly price among the candidates (for the estimate). */
export async function cheapestHourly() {
  const c = (await podCandidates()).find((x) => x.usd != null);
  return c
    ? { usd: c.usd, gpu: c.gpu, cloud: c.cloud }
    : { usd: FALLBACK_HOURLY_USD, gpu: null, cloud: null };
}

// ---------------------------------------------------------------------------
// Pods
// ---------------------------------------------------------------------------
/** Shell start command: install the libraries, write the server from the env and run it (exit = pod ends). */
const BOOT = [
  'set -e',
  'pip install --no-cache-dir -q "diffusers==0.32.2" "transformers==4.47.1" "accelerate==1.2.1" sentencepiece protobuf hf_transfer',
  'echo "$LL_SERVER_B64" | base64 -d > /ll_server.py',
  'exec python -u /ll_server.py',
].join(' && ');

/**
 * Rent a pod for a job: tries every candidate (cheapest first) until RunPod accepts one.
 * @returns {Promise<{ id: string, gpu: string, cloud: string, costHr: number }>}
 */
export async function createPod({ jobId, token, maxMinutes }) {
  const c = getConfig();
  const env = {
    LL_TOKEN: token,
    LL_IDLE_MIN: String(c.RUNPOD_POD_IDLE_MINUTES),
    LL_MAX_MIN: String(Math.ceil(maxMinutes)),
    LL_SERVER_B64: Buffer.from(POD_SERVER).toString('base64'),
    HF_HUB_ENABLE_HF_TRANSFER: '1',
    PYTHONUNBUFFERED: '1',
    ...(c.HF_TOKEN ? { HF_TOKEN: c.HF_TOKEN } : {}),
  };
  const stopAt = new Date(Date.now() + maxMinutes * 60_000).toISOString();
  const tried = [];
  for (const cand of await podCandidates()) {
    const body = {
      name: `${POD_NAME_PREFIX}${String(jobId).slice(0, 8)}`,
      image: POD_IMAGE,
      gpu: { id: cand.gpu, count: 1, minCudaVersion: '12.4' },
      cloud: cand.cloud,
      disk: 80,
      ports: [`${POD_PORT}/http`],
      env,
      entrypoint: ['bash', '-c'],
      cmd: [BOOT],
      stopAt,
      restarts: { policy: 'NEVER', terminateOnExit: true },
    };
    try {
      const pod = await rest('POST', '/pods', body, { timeoutMs: 60_000 });
      if (!pod?.id) throw new PodError('RunPod did not return a pod id');
      return {
        id: pod.id,
        gpu: pod.gpu?.id ?? cand.gpu,
        cloud: pod.cloud ?? cand.cloud,
        costHr: Number(pod.cost) > 0 ? Number(pod.cost) : (cand.usd ?? FALLBACK_HOURLY_USD),
      };
    } catch (err) {
      if (!(err instanceof PodError)) throw err;
      // 400 = no capacity (or a request problem: tried on the next one too); 403 = no access to this pool;
      // 5xx / 429 = try the next one. 401 / 402 / 409 / 422 stop at once: another GPU will not help.
      if ([401, 402, 409, 422].includes(err.status) || err.code === 'NO_KEY') throw err;
      if (err.status === 403 && /scope|grant/i.test(err.message)) throw err;
      tried.push(`${cand.gpu} (${cand.cloud.toLowerCase()}): ${err.message}`);
      if (err.status === 429) await sleep(5_000);
    }
  }
  throw new PodError(`No GPU could be rented now. ${tried.slice(-3).join(' | ')}`.slice(0, 500), {
    code: 'NO_CAPACITY',
  });
}

export const getPod = (id) => rest('GET', `/pods/${encodeURIComponent(id)}`);

/** Terminate (not stop): nothing is kept, nothing is charged afterwards. A pod that is already gone is fine. */
export async function terminatePod(id) {
  try {
    await rest('DELETE', `/pods/${encodeURIComponent(id)}`);
    return true;
  } catch (err) {
    if (err instanceof PodError && err.status === 404) return true;
    throw err;
  }
}

/** Our photo pods (name prefix), any status. */
export async function listOurPods() {
  return listOf(await rest('GET', '/pods')).filter((p) => String(p?.name ?? '').startsWith(POD_NAME_PREFIX));
}

// ---------------------------------------------------------------------------
// The image server on the pod
// ---------------------------------------------------------------------------
async function podFetch(podId, token, path, { method = 'GET', body, timeoutMs = 20_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(`${podUrl(podId)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    return null; // not reachable (yet), or timed out
  } finally {
    clearTimeout(timer);
  }
}

/** The server's state: { ready, error, loaded_s, uptime_s, stage } or null while it is not reachable. */
export async function podHealth(podId, token) {
  const res = await podFetch(podId, token, '/health');
  if (!res || !res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * One image. The proxy allows 100 s per request; the server makes one image at a time.
 * @returns {Promise<{ jpeg: Buffer, seconds: number|null }>}
 */
export async function podGenerate(podId, token, { prompt, width, height, steps, seed = null }) {
  const res = await podFetch(podId, token, '/generate', {
    method: 'POST',
    body: { prompt, width, height, steps, seed },
    timeoutMs: 95_000,
  });
  if (!res) throw new PodError('the rented GPU did not answer', { retryable: true });
  if (res.ok) {
    const jpeg = Buffer.from(await res.arrayBuffer());
    if (jpeg.length < 1000) throw new PodError('the rented GPU sent an empty image', { retryable: true });
    const s = Number(res.headers.get('x-gen-seconds'));
    return { jpeg, seconds: Number.isFinite(s) ? s : null };
  }
  let detail = '';
  try {
    detail = String((await res.json())?.error ?? '');
  } catch {
    /* empty */
  }
  // 404 from the proxy = the pod is gone; 502 / 503 / 524 = busy or restarting: try again.
  if (res.status === 404) throw new PodError('the rented GPU is gone', { status: 404, gone: true });
  if (res.status === 400) throw new PodError(`bad request: ${detail}`.slice(0, 200), { status: 400 });
  throw new PodError(`rented GPU ${res.status}${detail ? `: ${detail}` : ''}`.slice(0, 200), {
    status: res.status,
    retryable: true,
  });
}

// The server that runs on the pod (Python standard library + diffusers). Kept here, sent in the pod's env.
export const POD_SERVER = String.raw`
import io, json, os, threading, time, traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["LL_TOKEN"]
IDLE_S = float(os.environ.get("LL_IDLE_MIN", "10")) * 60
MAX_S = float(os.environ.get("LL_MAX_MIN", "180")) * 60
MODEL = os.environ.get("LL_MODEL", "black-forest-labs/FLUX.1-schnell")
START = time.time()
state = {"ready": False, "error": None, "stage": "loading", "loaded_s": None, "images": 0}
last = [time.time()]
lock = threading.Lock()
pipe = [None]


def load():
    try:
        import torch
        from diffusers import FluxPipeline
        state["stage"] = "downloading"
        p = FluxPipeline.from_pretrained(MODEL, torch_dtype=torch.bfloat16)
        state["stage"] = "to_gpu"
        p.to("cuda")
        p.set_progress_bar_config(disable=True)
        pipe[0] = p
        state["ready"] = True
        state["stage"] = "ready"
        state["loaded_s"] = round(time.time() - START)
        last[0] = time.time()
        print("ready after", state["loaded_s"], "s", flush=True)
    except Exception as e:
        state["error"] = (type(e).__name__ + ": " + str(e))[:500]
        state["stage"] = "error"
        traceback.print_exc()


def watchdog():
    # Every way out ends the process, and with restarts NEVER + terminateOnExit RunPod then ends the pod.
    while True:
        time.sleep(15)
        now = time.time()
        if now - START > MAX_S:
            print("time limit reached", flush=True)
            os._exit(0)
        if state["error"] and now - last[0] > 300:
            os._exit(1)
        if state["ready"] and now - last[0] > IDLE_S:
            print("idle, exiting", flush=True)
            os._exit(0)
        if not state["ready"] and not state["error"] and now - START > 45 * 60:
            print("start took too long", flush=True)
            os._exit(1)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _ok(self):
        return self.headers.get("Authorization", "") == "Bearer " + TOKEN

    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if not self._ok():
            return self._json(401, {"error": "unauthorized"})
        if self.path == "/health":
            return self._json(200, dict(state, uptime_s=round(time.time() - START)))
        return self._json(404, {"error": "not found"})

    def do_POST(self):
        if not self._ok():
            return self._json(401, {"error": "unauthorized"})
        if self.path != "/generate":
            return self._json(404, {"error": "not found"})
        if not state["ready"]:
            return self._json(503, {"error": state["error"] or "loading"})
        n = int(self.headers.get("Content-Length", "0") or 0)
        if n <= 0 or n > 20000:
            return self._json(400, {"error": "body size"})
        try:
            req = json.loads(self.rfile.read(n))
            prompt = str(req.get("prompt") or "")[:4000]
            w = int(req.get("width") or 1024)
            h = int(req.get("height") or 768)
            steps = max(1, min(int(req.get("steps") or 4), 12))
            seed = req.get("seed")
        except Exception:
            return self._json(400, {"error": "bad json"})
        if not prompt or not (256 <= w <= 1536 and 256 <= h <= 1536) or w % 16 or h % 16:
            return self._json(400, {"error": "bad prompt or size"})
        last[0] = time.time()
        try:
            import torch
            with lock:
                g = torch.Generator("cuda").manual_seed(int(seed)) if seed is not None else None
                t = time.time()
                img = pipe[0](prompt, width=w, height=h, num_inference_steps=steps, guidance_scale=0.0,
                              max_sequence_length=512, generator=g).images[0]
                secs = time.time() - t
            buf = io.BytesIO()
            img.convert("RGB").save(buf, "JPEG", quality=92)
            b = buf.getvalue()
            state["images"] += 1
            last[0] = time.time()
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(b)))
            self.send_header("X-Gen-Seconds", "%.2f" % secs)
            self.end_headers()
            self.wfile.write(b)
        except Exception as e:
            traceback.print_exc()
            last[0] = time.time()
            return self._json(500, {"error": (type(e).__name__ + ": " + str(e))[:300]})


threading.Thread(target=load, daemon=True).start()
threading.Thread(target=watchdog, daemon=True).start()
ThreadingHTTPServer(("0.0.0.0", 8000), H).serve_forever()
`;
