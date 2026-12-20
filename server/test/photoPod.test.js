import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig({
  RUNPOD_API_KEY: '',
  RUNPOD_POD_API_KEY: 'pod-key',
  RUNPOD_POD_GPUS: 'NVIDIA RTX A6000,NVIDIA A40',
});

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/geminiService.js', () => ({
  generateJson: vi.fn(),
  assertAiAllowed: vi.fn(async () => {}),
  AiUnavailableError: class AiUnavailableError extends Error {},
}));
vi.mock('../src/services/settingsService.js', () => ({ getSetting: vi.fn(async (_k, d) => d) }));

const pc = await import('../src/services/runpodPodClient.js');
const session = await import('../src/services/admin/photoPodSession.js');
const { photoTick, processItem } = await import('../src/services/admin/photoWorker.js');

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const REST = 'https://api.runpod.io/v2';

/** fetch stand-in: routes by method + URL; records every call. */
function router(routes) {
  const calls = [];
  const fn = vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : null });
    for (const [re, h] of routes) if (re.test(`${method} ${url}`)) return h({ method, url, init });
    return json({ detail: 'no route' }, 500);
  });
  fn.calls = calls;
  return fn;
}

const CATALOG = [
  { id: 'NVIDIA RTX A6000', price: { community: 0.49, secure: 0.79 } },
  { id: 'NVIDIA A40', price: { community: 0.35, secure: 0.44 } },
];

let jobParams;
let finished;
function makeDb({ jobStatus = 'running', pending = 3, claim = [] } = {}) {
  jobParams = { style: 'blend' };
  finished = [];
  fake = fakeDb({
    tables: {
      photo_jobs: (ops) => {
        const up = ops.find((o) => o[0] === 'update');
        if (up) {
          if (up[1].params) jobParams = up[1].params;
          if (up[1].status) jobStatus = up[1].status;
          return { data: null };
        }
        return {
          data: {
            id: 'job-1',
            status: jobStatus,
            endpoint: pc.POD_ENDPOINT,
            width: 1024,
            height: 768,
            steps: 4,
            guidance: 3.5,
            concurrency: 2,
            params: jobParams,
          },
        };
      },
      photo_job_items: (ops) => {
        const up = ops.find((o) => o[0] === 'update');
        if (up) {
          finished.push(up[1]);
          return { data: null };
        }
        if (ops.some((o) => o[0] === 'select' && o[2]?.head)) return { data: null, count: pending };
        return { data: { id: 'it-1', cost_usd: 0.01 } };
      },
      ai_call_log: () => ({ data: [] }),
    },
    rpc: {
      photo_claim_items: () => ({ data: claim.splice(0, 1) }),
      photo_job_refresh: () => ({ data: null }),
      photo_finish_item: (a) => {
        finished.push(a);
        return { data: null };
      },
    },
  });
}

beforeEach(() => makeDb());
afterEach(async () => {
  await session.stopPod('test cleanup');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('rented GPU client', () => {
  it('rents the cheapest GPU first, goes on after "no capacity" (400), with every safety limit set', async () => {
    const f = router([
      [/GET .*\/catalog\/gpus/, () => json(CATALOG)],
      [
        /POST .*\/pods$/,
        ({ init }) => {
          const b = JSON.parse(init.body);
          return b.gpu.id === 'NVIDIA A40' && b.cloud === 'COMMUNITY'
            ? json({ detail: 'There are no instances currently available' }, 400)
            : json({ id: 'pod-9', cost: 0.44, gpu: { id: b.gpu.id }, cloud: b.cloud }, 201);
        },
      ],
    ]);
    vi.stubGlobal('fetch', f);
    const pod = await pc.createPod({ jobId: 'abcdef12-xx', token: 'tok', maxMinutes: 90 });
    const tries = f.calls.filter((c) => c.method === 'POST').map((c) => `${c.body.gpu.id}/${c.body.cloud}`);
    // A40 community (0.35) → A40 secure (0.44): the cheapest that RunPod accepts.
    expect(tries).toEqual(['NVIDIA A40/COMMUNITY', 'NVIDIA A40/SECURE']);
    expect(pod).toEqual({ id: 'pod-9', gpu: 'NVIDIA A40', cloud: 'SECURE', costHr: 0.44 });
    const body = f.calls.find((c) => c.method === 'POST').body;
    expect(body.name).toBe('lifelamp-photo-abcdef12');
    expect(body.restarts).toEqual({ policy: 'NEVER', terminateOnExit: true });
    expect(Date.parse(body.stopAt) - Date.now()).toBeGreaterThan(89 * 60_000);
    expect(body.ports).toEqual(['8000/http']);
    expect(body.env.LL_TOKEN).toBe('tok');
    expect(body.env.LL_IDLE_MIN).toBe('10');
    expect(Buffer.from(body.env.LL_SERVER_B64, 'base64').toString()).toMatch(/def watchdog/);
    expect(f.calls[1].url).toBe(`${REST}/pods`);
  });

  it('stops at once on a low balance (402) or a key without pod scopes (403)', async () => {
    vi.stubGlobal(
      'fetch',
      router([
        [/catalog/, () => json(CATALOG)],
        [/POST .*\/pods$/, () => json({ detail: 'insufficient balance' }, 402)],
      ]),
    );
    await expect(pc.createPod({ jobId: 'j', token: 't', maxMinutes: 60 })).rejects.toMatchObject({
      status: 402,
    });
    const f = router([
      [/catalog/, () => json({ detail: 'this token does not grant catalog:read' }, 403)],
      [/POST .*\/pods$/, () => json({ detail: 'this token does not grant pods:write' }, 403)],
    ]);
    vi.stubGlobal('fetch', f);
    const err = await pc.createPod({ jobId: 'j', token: 't', maxMinutes: 60 }).catch((e) => e);
    expect(err.status).toBe(403);
    expect(session.podReason(err)).toMatch(/pods:read, pods:write and catalog:read/);
    expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('reads images and tells a gone pod from a busy one', async () => {
    vi.stubGlobal(
      'fetch',
      router([
        [
          /pod-a-8000.*\/generate/,
          () => new Response(Buffer.alloc(5000, 1), { status: 200, headers: { 'x-gen-seconds': '3.20' } }),
        ],
        [/pod-b-8000/, () => new Response('not found', { status: 404 })],
        [/pod-c-8000/, () => json({ error: 'loading' }, 503)],
      ]),
    );
    const ok = await pc.podGenerate('pod-a', 't', { prompt: 'a train', width: 1024, height: 768, steps: 4 });
    expect(ok.seconds).toBe(3.2);
    await expect(pc.podGenerate('pod-b', 't', { prompt: 'x' })).rejects.toMatchObject({ gone: true });
    await expect(pc.podGenerate('pod-c', 't', { prompt: 'x' })).rejects.toMatchObject({ retryable: true });
  });
});

describe('rented GPU job', () => {
  const routes = (extra = []) => [
    ...extra,
    [/catalog/, () => json(CATALOG)],
    [
      /POST .*\/pods$/,
      () => json({ id: 'pod-1', cost: 0.36, gpu: { id: 'NVIDIA A40' }, cloud: 'COMMUNITY' }, 201),
    ],
    [/pod-1-8000.*\/health/, () => json({ ready: true, loaded_s: 400, stage: 'ready' })],
    [/DELETE .*\/pods\/pod-1/, () => new Response(null, { status: 204 })],
    [/GET .*\/pods\/pod-1$/, () => json({ id: 'pod-1', status: 'RUNNING' })],
  ];

  it('rents the pod, works the items and always terminates it afterwards', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 5000 });
    makeDb({ pending: 1, claim: [] });
    const f = router(routes());
    vi.stubGlobal('fetch', f);
    await photoTick();
    expect(f.calls.some((c) => c.method === 'POST' && c.url.endsWith('/pods'))).toBe(true);
    expect(f.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/pods/pod-1'))).toBe(true);
    expect(session.activePod()).toBeNull();
    expect(jobParams.pod).toMatchObject({ id: 'pod-1', state: 'stopped', gpu: 'NVIDIA A40', cost_hr: 0.36 });
    // The pod time not charged to an image is booked on the job.
    expect(finished.some((u) => u.cost_usd > 0.01)).toBe(true);
  });

  it('pauses the job and terminates the pod when the model does not load', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 5000 });
    makeDb({ pending: 2 });
    const f = router(
      routes([
        [/pod-1-8000.*\/health/, () => json({ ready: false, error: 'OSError: disk full', stage: 'error' })],
      ]),
    );
    vi.stubGlobal('fetch', f);
    await photoTick();
    expect(f.calls.some((c) => c.method === 'DELETE')).toBe(true);
    expect(jobParams.pod.state).toBe('stopped');
    const pausedWith = fake.calls
      .filter((c) => c.table === 'photo_jobs')
      .map((c) => c.ops.find((o) => o[0] === 'update')?.[1])
      .find((u) => u?.status === 'paused');
    expect(pausedWith.paused_reason).toMatch(/disk full/);
  });

  it('a photo without a running pod pauses the job instead of failing it', async () => {
    makeDb();
    fake = fakeDb({
      tables: {
        articles: () => ({
          data: {
            id: 'a1',
            title: 'Trains',
            image_prompt: 'Must show: a train. Layout: one subject. Centre: a red train.',
            image_prompt_style: 'blend',
            status: 'published',
          },
        }),
        article_photos: () => ({ data: [] }),
        ai_call_log: () => ({ data: null }),
      },
    });
    vi.stubGlobal('fetch', router([[/GET .*\/pods\//, () => json({}, 404)]]));
    const r = await processItem(
      {
        id: 'job-1',
        endpoint: pc.POD_ENDPOINT,
        width: 1024,
        height: 768,
        steps: 4,
        overwrite_ai: true,
        params: {},
      },
      { id: 'i1', article_id: 'a1', attempts: 1 },
    );
    expect(r.status).toBe('pause');
    expect(r.pauseReason).toMatch(/Resume rents a new one/);
  });

  it('the sweep terminates orphan photo pods but not young ones or other pods', async () => {
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    const f = router([
      [
        /GET .*\/pods$/,
        () =>
          json([
            { id: 'orphan', name: 'lifelamp-photo-1234abcd', createdAt: old, status: 'RUNNING' },
            { id: 'young', name: 'lifelamp-photo-5678abcd', createdAt: new Date().toISOString() },
            { id: 'other', name: 'my-own-training-pod', createdAt: old },
          ]),
      ],
      [/DELETE/, () => new Response(null, { status: 204 })],
    ]);
    vi.stubGlobal('fetch', f);
    expect(await session.sweepPods()).toBe(1);
    expect(f.calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual([`${REST}/pods/orphan`]);
  });

  it('keeps the pod time inside the job limit', () => {
    expect(session.podMinutes(800, 5)).toBe(Math.ceil(24 + (800 * 5 * 1.5) / 60 + 15));
    expect(session.podMinutes(100_000, 5)).toBe(4 * 60); // RUNPOD_POD_MAX_HOURS
    expect(session.podMinutes(1, 5)).toBeGreaterThanOrEqual(30);
  });
});
