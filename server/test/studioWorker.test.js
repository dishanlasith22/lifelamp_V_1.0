import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

// Content studio v2 worker: retries with backoff, pause on rate limit / AI off, admin pause, results recorded.
let fake;
let state;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/catalogArticleService.js', () => ({
  generateCatalogArticle: vi.fn(),
  translateCatalogArticle: vi.fn(),
}));

useTestConfig();
const worker = await import('../src/services/admin/studioWorker.js');
const { generateCatalogArticle } = await import('../src/services/catalogArticleService.js');
const { AiUnavailableError } = await import('../src/services/geminiService.js');

const usage = (cost = 0.001) => ({ input: 100, output: 200, cost });
const job = (over = {}) => ({
  id: 'job1',
  type: 'generate',
  status: 'queued',
  done: 0,
  concurrency: 1,
  model: 'm',
  ...over,
});

function setup(itemCount = 1) {
  state = {
    jobStatus: 'running',
    items: Array.from({ length: itemCount }, (_, i) => ({
      id: i + 1,
      title_id: `t${i + 1}`,
      status: 'pending',
    })),
    finished: [],
    released: [],
    jobUpdates: [],
  };
  fake = fakeDb({
    tables: {
      generation_jobs: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        if (upd) {
          state.jobUpdates.push(upd[1]);
          if (upd[1].status) state.jobStatus = upd[1].status;
          return { data: null, error: null };
        }
        return { data: { status: state.jobStatus }, error: null };
      },
      generation_job_items: () => ({
        count: state.items.filter((i) => ['pending', 'running'].includes(i.status)).length,
        error: null,
      }),
      article_titles: () => ({ data: { title: 'What Was the Big Bang?' }, error: null }),
    },
    rpc: {
      studio_claim_items: () => {
        if (state.jobStatus !== 'running') return { data: [], error: null };
        const it = state.items.find((i) => i.status === 'pending');
        if (!it) return { data: [], error: null };
        it.status = 'running';
        return { data: [it], error: null };
      },
      studio_finish_item: (a) => {
        state.finished.push(a);
        state.items.find((i) => i.id === a.p_item).status = a.p_status;
        return { data: { job_status: 'running' }, error: null };
      },
      studio_release_item: (a) => {
        state.released.push(a);
        state.items.find((i) => i.id === a.p_item).status = 'pending';
        return { data: null, error: null };
      },
    },
  });
}

beforeEach(() => {
  vi.mocked(generateCatalogArticle).mockReset();
  worker.setWorkerSleep(async () => {});
});

describe('studio worker', () => {
  it('saves each article and completes the job, with tokens and cost per item', async () => {
    setup(2);
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'created',
      articleId: 'a1',
      usage: usage(),
    });
    await worker.runJob(job({ concurrency: 2 }));
    expect(state.finished.map((f) => f.p_status)).toEqual(['done', 'done']);
    expect(state.finished[0]).toMatchObject({ p_in: 100, p_out: 200, p_cost: 0.001, p_result: 'a1' });
    expect(generateCatalogArticle).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ jobId: 'job1', model: 'm' }),
    );
    expect(state.jobStatus).toBe('completed');
  });

  it('repeated 503 overloads pause the job without failing the item', async () => {
    setup(1);
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'failed',
      reason: 'error',
      errorStatus: 503,
      usage: usage(0),
    });
    await worker.runJob(job());
    expect(state.jobStatus).toBe('paused');
    expect(state.jobUpdates.at(-1).paused_reason).toMatch(/busy/);
    expect(state.finished).toHaveLength(0);
    expect(state.items[0].status).toBe('pending');
  });

  it('retries a 503 with backoff and adds up the usage of every attempt', async () => {
    setup(1);
    const sleep = vi.fn(async () => {});
    worker.setWorkerSleep(sleep);
    vi.mocked(generateCatalogArticle)
      .mockResolvedValueOnce({ status: 'failed', reason: 'error', errorStatus: 503, usage: usage(0) })
      .mockResolvedValueOnce({ status: 'created', articleId: 'a1', usage: usage(0.002) });
    await worker.runJob(job());
    expect(generateCatalogArticle).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalled();
    expect(state.finished[0]).toMatchObject({ p_status: 'done', p_in: 200, p_cost: 0.002 });
  });

  it('repeated 429s: the item goes back to the queue (not failed) and the job pauses', async () => {
    setup(2);
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'failed',
      reason: 'error',
      errorStatus: 429,
      usage: usage(0),
    });
    await worker.runJob(job());
    expect(generateCatalogArticle).toHaveBeenCalledTimes(worker.MAX_ATTEMPTS);
    expect(state.finished).toHaveLength(0);
    expect(state.released).toHaveLength(1);
    expect(state.items.map((i) => i.status)).toEqual(['pending', 'pending']);
    expect(state.jobStatus).toBe('paused');
    expect(state.jobUpdates.at(-1).paused_reason).toMatch(/429/);
  });

  it('a refusal (no established theory) gets one more try, then fails', async () => {
    setup(1);
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'insufficient_theory',
      reason: 'insufficient_theory',
      usage: usage(),
    });
    await worker.runJob(job());
    expect(generateCatalogArticle).toHaveBeenCalledTimes(2);
    expect(state.finished[0]).toMatchObject({ p_status: 'failed' });
    expect(state.jobStatus).toBe('completed');
  });

  it('a refusal followed by a good answer is saved', async () => {
    setup(1);
    vi.mocked(generateCatalogArticle)
      .mockResolvedValueOnce({ status: 'insufficient_theory', reason: 'insufficient_theory', usage: usage() })
      .mockResolvedValueOnce({ status: 'created', articleId: 'a1', usage: usage() });
    await worker.runJob(job());
    expect(state.finished[0]).toMatchObject({ p_status: 'done', p_in: 200 });
  });

  it('records an existing article as skipped (never generated twice)', async () => {
    setup(1);
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'exists',
      articleId: 'a0',
      usage: usage(0),
    });
    await worker.runJob(job());
    expect(state.finished[0]).toMatchObject({ p_status: 'skipped', p_result: 'a0' });
  });

  it('puts the item back and pauses when AI is switched off', async () => {
    setup(1);
    vi.mocked(generateCatalogArticle).mockRejectedValue(new AiUnavailableError('global_cap'));
    await worker.runJob(job());
    expect(state.released).toHaveLength(1);
    expect(state.items[0].status).toBe('pending');
    expect(state.jobStatus).toBe('paused');
    expect(state.jobUpdates.at(-1).paused_reason).toMatch(/global_cap/);
  });

  it('an admin pause during a retry wait releases the item', async () => {
    setup(1);
    worker.setWorkerSleep(async () => {
      state.jobStatus = 'paused'; // admin pressed Pause while the worker waited
      await new Promise((r) => setTimeout(r, 1600)); // past the status check interval
    });
    vi.mocked(generateCatalogArticle).mockResolvedValue({
      status: 'failed',
      reason: 'error',
      errorStatus: 500,
      usage: usage(0),
    });
    await worker.runJob(job());
    expect(generateCatalogArticle).toHaveBeenCalledTimes(1);
    expect(state.released).toHaveLength(1);
    expect(state.finished).toHaveLength(0);
    expect(state.jobStatus).toBe('paused');
  });

  it('sets the job running with a fresh ETA base', async () => {
    setup(0);
    await worker.runJob(job({ done: 7 }));
    expect(state.jobUpdates[0]).toMatchObject({ status: 'running', run_base_done: 7 });
  });
});
