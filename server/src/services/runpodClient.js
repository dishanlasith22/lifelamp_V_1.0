// RunPod image models for the admin Photo studio (CLAUDE.md "Photo studio").
// Only this file talks to the RunPod API. The key stays on the server (RUNPOD_API_KEY).
// Public Flux endpoints (checked Dec 2026, docs.runpod.io/public-endpoints): POST {base}/{endpoint}/runsync with
// { input: { prompt, negative_prompt, width, height, num_inference_steps, guidance, seed, image_format } } →
// { id, status: COMPLETED | FAILED | IN_QUEUE | IN_PROGRESS, output: { result | image_url, cost } } (seen live Dec 2026:
// output.result = the https link). A /runsync call that is
// still queued is followed with GET {base}/{endpoint}/status/{id}. Output links expire after 7 days, so the caller
// copies the image into our storage at once. Own (custom) endpoints may return base64 images instead: both work.
import { getConfig } from '../config.js';

export const ENDPOINT_RE = /^[a-z0-9][a-z0-9-]{2,80}$/;

// What each known public model takes and costs (checked live Dec 2026, docs.runpod.io/model-apis). Flux Schnell now
// runs on a backend that ignores width / height and always returns 1024 x 1024 for $0.003; P-Image takes an aspect
// ratio, Z-Image a "W*H" size from a fixed list. Every image is centre-cropped to the job's size afterwards
// (photoWorker.toFeedJpeg), so the feed shape is right whatever the model returns. Unknown (own) endpoints get
// width + height + size; their price comes from RunPod's reported cost.
const ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];
const Z_SIZES = ['1024*1024', '1280*1280', '1024*768', '768*1024', '1280*720', '720*1280'];
const ratio = (s, sep) => {
  const [w, h] = s.split(sep).map(Number);
  return w / h;
};
const nearest = (list, sep, w, h) =>
  list.reduce((best, s) =>
    Math.abs(Math.log(ratio(s, sep) / (w / h))) < Math.abs(Math.log(ratio(best, sep) / (w / h))) ? s : best,
  );

export const MODELS = {
  'black-forest-labs-flux-1-schnell': {
    label: 'Flux Schnell',
    perImage: 0.003,
    input: (p) => ({
      width: p.width,
      height: p.height,
      num_inference_steps: p.steps ?? 4,
      guidance: p.guidance ?? 3.5,
      image_format: 'jpeg',
    }),
  },
  'black-forest-labs-flux-1-dev': {
    label: 'Flux Dev',
    perMp: 0.02,
    input: (p) => ({
      width: p.width,
      height: p.height,
      num_inference_steps: p.steps ?? 28,
      guidance: p.guidance ?? 3.5,
      image_format: 'jpeg',
    }),
  },
  'p-image-t2i': {
    label: 'P-Image',
    perImage: 0.005,
    input: (p) => ({ aspect_ratio: nearest(ASPECTS, ':', p.width, p.height) }),
  },
  'z-image-turbo': {
    label: 'Z-Image Turbo',
    perImage: 0.005,
    input: (p) => ({ size: nearest(Z_SIZES, '*', p.width, p.height), output_format: 'jpeg' }),
  },
};

/** The input object for one image on this endpoint. */
export function buildInput(endpoint, p) {
  const m = MODELS[endpoint];
  const own = m
    ? m.input(p)
    : {
        width: p.width,
        height: p.height,
        size: `${p.width}*${p.height}`,
        num_inference_steps: p.steps ?? 4,
        guidance: p.guidance ?? 3.5,
        image_format: 'jpeg',
      };
  return {
    prompt: p.prompt,
    ...(p.negativePrompt ? { negative_prompt: p.negativePrompt } : {}),
    ...own,
    seed: p.seed ?? -1,
  };
}

export class RunpodError extends Error {
  /** @param {string} message @param {{ status?: number|null, retryable?: boolean, rateLimited?: boolean }} [o] */
  constructor(message, { status = null, retryable = false, rateLimited = false } = {}) {
    super(message);
    this.name = 'RunpodError';
    this.status = status;
    this.retryable = retryable;
    this.rateLimited = rateLimited;
  }
}

export const runpodConfigured = () => Boolean(getConfig().RUNPOD_API_KEY);
export const imageEndpoints = () => getConfig().RUNPOD_IMAGE_ENDPOINTS ?? [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(url, { method = 'GET', body, timeoutMs = 90_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${getConfig().RUNPOD_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new RunpodError(err?.name === 'AbortError' ? 'timeout' : 'network error', { retryable: true });
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    // Never log or return the key; RunPod's own error text is safe and short.
    const msg = String(json?.error ?? json?.message ?? `HTTP ${res.status}`).slice(0, 200);
    throw new RunpodError(msg, {
      status: res.status,
      retryable: res.status === 429 || res.status >= 500,
      rateLimited: res.status === 429,
    });
  }
  return json ?? {};
}

/**
 * The image in a RunPod output, whatever shape the worker returns.
 * @returns {{ url: string }|{ base64: string }|null}
 */
export function pickImage(output) {
  const asImage = (v) => {
    if (!v) return null;
    if (typeof v === 'string') {
      if (/^https:\/\//.test(v)) return { url: v };
      const m = v.match(/^data:image\/[a-z+]+;base64,(.+)$/);
      if (m) return { base64: m[1] };
      if (v.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 200))) return { base64: v };
      return null;
    }
    if (typeof v === 'object') {
      return (
        asImage(v.image_url) ??
        asImage(v.result) ??
        asImage(v.url) ??
        asImage(v.image) ??
        asImage(v.image_base64) ??
        asImage(v.data) ??
        asImage(v.images?.[0]) ??
        asImage(v.image_urls?.[0]) ??
        asImage(v.output) ??
        null
      );
    }
    return null;
  };
  if (Array.isArray(output)) return asImage(output[0]);
  return asImage(output);
}

export const pickCost = (output) => {
  const c = Number(output?.cost);
  return Number.isFinite(c) && c >= 0 ? c : null;
};

/** Expected USD for one image (null when the endpoint's price is unknown). */
export const priceFor = (endpoint, width, height) => {
  const m = MODELS[endpoint];
  if (m?.perImage != null) return m.perImage;
  if (m?.perMp == null) return null;
  return Math.round(((width * height) / 1_000_000) * m.perMp * 1e6) / 1e6;
};

/**
 * Make one image.
 * @param {{ endpoint: string, prompt: string, negativePrompt?: string|null, width: number, height: number,
 *   steps?: number, guidance?: number, seed?: number }} p
 * @returns {Promise<{ id: string|null, image: {url:string}|{base64:string}, cost: number|null, executionMs: number|null }>}
 */
export async function generateImage(p) {
  if (!runpodConfigured()) throw new RunpodError('RUNPOD_API_KEY is not set');
  if (!ENDPOINT_RE.test(p.endpoint ?? '')) throw new RunpodError('bad endpoint id');
  const base = `${getConfig().RUNPOD_API_BASE.replace(/\/+$/, '')}/${p.endpoint}`;
  const input = buildInput(p.endpoint, p);
  let job = await call(`${base}/runsync`, { method: 'POST', body: { input }, timeoutMs: 120_000 });
  const deadline = Date.now() + 5 * 60_000;
  while (['IN_QUEUE', 'IN_PROGRESS'].includes(job.status) && job.id) {
    if (Date.now() > deadline) throw new RunpodError('timed out waiting for the image', { retryable: true });
    await sleep(2500);
    job = await call(`${base}/status/${encodeURIComponent(job.id)}`, { timeoutMs: 30_000 });
  }
  if (job.status !== 'COMPLETED') {
    throw new RunpodError(String(job.error ?? job.status ?? 'no status').slice(0, 200), {
      retryable: ['TIMED_OUT', 'CANCELLED'].includes(job.status),
    });
  }
  const image = pickImage(job.output);
  if (!image) throw new RunpodError('no image in the response');
  return {
    id: job.id ?? null,
    image,
    cost: pickCost(job.output),
    executionMs: Number.isFinite(job.executionTime) ? job.executionTime : null,
  };
}

/** Download an image RunPod made (https only, max 20 MB). */
export async function downloadImage(url, { timeoutMs = 60_000 } = {}) {
  if (!/^https:\/\//.test(url)) throw new RunpodError('image url is not https');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new RunpodError(`image download HTTP ${res.status}`, { retryable: res.status >= 500 });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 20 * 1024 * 1024) throw new RunpodError('image is empty or too large');
    return buf;
  } catch (err) {
    if (err instanceof RunpodError) throw err;
    throw new RunpodError('image download failed', { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}
