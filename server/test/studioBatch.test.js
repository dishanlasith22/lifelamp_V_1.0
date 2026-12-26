import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

// Content studio Claude batch jobs (migration 0022): one Message Batch per job, polled, results saved at 50% cost.
let fake;
let state;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/catalogArticleService.js', () => ({
  generateCatalogArticle: vi.fn(),
  translateCatalogArticle: vi.fn(),
  buildGenerateRequest: vi.fn(),
  buildTranslateRequest: vi.fn(),
  saveGeneratedArticle: vi.fn(),
  saveTranslation: vi.fn(),
}));
vi.mock('../src/services/aiUsageService.js', () => ({
  logAiCall: vi.fn(async () => 0.0005),
  countCallsToday: vi.fn(async () => 0),
  estimateCost: vi.fn(async () => null),
}));
vi.mock('../src/services/claudeClient.js', async (orig) => ({
  ...(await orig()),
  createClaudeBatch: vi.fn(),
  cancelClaudeBatch: vi.fn(),
  getClaudeBatch: vi.fn(),
  claudeBatchResults: vi.fn(),
}));
vi.mock('../src/services/geminiService.js', async (orig) => ({
  ...(await orig()),
  assertAiAllowed: vi.fn(async () => {}),
}));

useTestConfig({ ANTHROPIC_API_KEY: 'k' });
const worker = await import('../src/services/admin/studioWorker.js');
const cat = await import('../src/services/catalogArticleService.js');
const claude = await import('../src/services/claudeClient.js');
const { logAiCall } = await import('../src/services/aiUsageService.js');

const article = {
  insufficient_theory: false,
  title: 'Why Sleep Helps You Remember',
  summary: 'Sleep sorts and saves what you learned during the day.',
  body_md: 'x'.repeat(250),
  theory_name: 'Memory consolidation',
  discipline: 'health',
  source_refs: [{ title: 'Why We Sleep', author_or_org: 'Walker', type: 'book' }],
  confidence: 'high',
  dimension_tags: ['knowledge'],
  tags: ['sleep', 'memory', 'learning'],
};
const message = (obj) => ({
  content: [{ type: 'text', text: JSON.stringify(obj) }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 3000, output_tokens: 1500 },
});

function setup(itemCount, jobOver = {}) {
  state = {
    job: {
      id: 'job1',
      type: 'generate',
      status: 'running',
      done: 0,
      model: 'claude-haiku-5-5',
      batch: true,
      ...jobOver,
    },
    items: Array.from({ length: itemCount }, (_, i) => ({
      id: i + 1,
      title_id: `t${i + 1}`,
      status: 'pending',
    })),
    finished: [],
    released: [],
    titlesReset: [],
    jobUpdates: [],
  };
  fake = fakeDb({
    tables: {
      generation_jobs: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        if (upd) {
          state.jobUpdates.push(upd[1]);
          Object.assign(state.job, upd[1]);
          return { data: null, error: null };
        }
        return { data: { status: state.job.status }, error: null };
      },
      article_titles: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        if (!ops.some((o) => o[0] === 'not'))
          state.titlesReset.push([ops.find((o) => o[0] === 'in')[2], upd[1]]);
        return { data: null, error: null };
      },
      generation_job_items: (ops) => {
        const upd = ops.find((o) => o[0] === 'update');
        if (upd) {
          const ids = ops.find((o) => o[0] === 'in')[2];
          state.items.filter((i) => ids.includes(i.id)).forEach((i) => Object.assign(i, upd[1]));
          return { data: null, error: null };
        }
        if (ops.some((o) => o[0] === 'select' && o[1] === 'id, title_id'))
          return { data: state.items.filter((i) => i.status === 'pending'), error: null };
        if (ops.some((o) => o[0] === 'select' && o[1] === '*'))
          return { data: state.items.filter((i) => i.status === 'running'), error: null };
        return {
          count: state.items.filter((i) => ['pending', 'running'].includes(i.status)).length,
          error: null,
        };
      },
    },
    rpc: {
      studio_claim_items: ({ p_n }) => {
        if (state.job.status !== 'running') return { data: [], error: null };
        const got = state.items.filter((i) => i.status === 'pending').slice(0, p_n);
        got.forEach((i) => (i.status = 'running'));
        return { data: got, error: null };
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

const ready = (titleId) => ({
  status: 'ready',
  ctx: { titleId },
  systemPrompt: 'SYS',
  userContent: `TITLE for ${titleId}`,
  responseSchema: { type: 'object', properties: { title: { type: 'string' } } },
});
async function* results(list) {
  for (const r of list) yield r;
}

beforeEach(() => {
  vi.clearAllMocks();
  worker.setWorkerSleep(async () => {});
  worker.setBatchPollMs(1);
  vi.mocked(cat.buildGenerateRequest).mockImplementation(async (id) => ready(id));
  vi.mocked(cat.saveGeneratedArticle).mockResolvedValue({ status: 'created', articleId: 'a1' });
});

describe('studio Claude batch jobs', () => {
  it('sends all items as one batch, polls until it ends, saves results at half price', async () => {
    setup(2);
    vi.mocked(claude.createClaudeBatch).mockResolvedValue({ id: 'b1', processing_status: 'in_progress' });
    vi.mocked(claude.getClaudeBatch)
      .mockResolvedValueOnce({ processing_status: 'in_progress', request_counts: { processing: 2 } })
      .mockResolvedValueOnce({ processing_status: 'ended', request_counts: { succeeded: 1, errored: 1 } });
    vi.mocked(claude.claudeBatchResults).mockResolvedValue(
      results([
        { custom_id: '1', result: { type: 'succeeded', message: message(article) } },
        { custom_id: '2', result: { type: 'errored', error: { error: { type: 'overloaded_error' } } } },
      ]),
    );

    await worker.runJob({ ...state.job });

    const reqs = vi.mocked(claude.createClaudeBatch).mock.calls[0][0];
    expect(reqs).toHaveLength(2);
    expect(reqs[0].custom_id).toBe('1');
    expect(reqs[0].params).toMatchObject({ model: 'claude-haiku-5-5', system: 'SYS', max_tokens: 16000 });
    expect(reqs[0].params.output_config.format.type).toBe('json_schema');
    expect(state.jobUpdates.some((u) => u.batch_id === 'b1')).toBe(true);

    // Cost logged with the batch discount; the item keeps its tokens and cost.
    expect(logAiCall).toHaveBeenCalledWith(
      expect.objectContaining({ cost_factor: 0.5, input_tokens: 3000, output_tokens: 1500, job_id: 'job1' }),
    );
    expect(cat.saveGeneratedArticle).toHaveBeenCalledWith(
      { titleId: 't1' },
      expect.objectContaining({ title: article.title }),
      expect.objectContaining({ model: 'claude-haiku-5-5', cost_usd: 0.0005, generation_job_id: 'job1' }),
    );
    expect(state.finished.find((f) => f.p_item === 1)).toMatchObject({
      p_status: 'done',
      p_result: 'a1',
      p_in: 3000,
    });
    expect(state.finished.find((f) => f.p_item === 2)).toMatchObject({
      p_status: 'failed',
      p_error: 'Claude error: overloaded_error',
    });
    expect(state.job.batch_id).toBe(null);
  });

  it('an admin pause stops waiting but keeps the batch; resume collects it without sending again', async () => {
    setup(1);
    vi.mocked(claude.createClaudeBatch).mockResolvedValue({ id: 'b2', processing_status: 'in_progress' });
    vi.mocked(claude.getClaudeBatch).mockImplementation(async () => {
      state.job.status = 'paused'; // the admin pressed Pause while the batch was running
      return { processing_status: 'in_progress', request_counts: { processing: 1 } };
    });
    await worker.runJob({ ...state.job });
    expect(state.job.batch_id).toBe('b2');
    expect(state.items[0].status).toBe('running'); // still at Anthropic, not re-queued
    expect(state.finished).toHaveLength(0);

    // Resume: the job comes back with its batch_id; it is polled, not sent again.
    state.job.status = 'running';
    vi.mocked(claude.getClaudeBatch).mockResolvedValue({
      processing_status: 'ended',
      request_counts: { succeeded: 1 },
    });
    vi.mocked(claude.claudeBatchResults).mockResolvedValue(
      results([{ custom_id: '1', result: { type: 'succeeded', message: message(article) } }]),
    );
    await worker.runJob({ ...state.job });
    expect(claude.createClaudeBatch).toHaveBeenCalledTimes(1);
    expect(state.finished).toMatchObject([{ p_item: 1, p_status: 'done' }]);
  });

  it('a refused batch create puts every item back and pauses the job', async () => {
    setup(2);
    vi.mocked(claude.createClaudeBatch).mockRejectedValue(Object.assign(new Error('x'), { status: 529 }));
    await worker.runJob({ ...state.job });
    expect(state.released).toHaveLength(2);
    expect(state.items.every((i) => i.status === 'pending')).toBe(true);
    expect(state.job.status).toBe('paused');
    expect(state.job.paused_reason).toMatch(/529/);
  });

  it('invalid JSON and titles that already have an article are recorded, not saved', async () => {
    setup(2);
    vi.mocked(cat.buildGenerateRequest).mockImplementation(async (id) =>
      id === 't2' ? { status: 'exists', articleId: 'old' } : ready(id),
    );
    vi.mocked(claude.createClaudeBatch).mockResolvedValue({ id: 'b3', processing_status: 'in_progress' });
    vi.mocked(claude.getClaudeBatch).mockResolvedValue({ processing_status: 'ended', request_counts: {} });
    vi.mocked(claude.claudeBatchResults).mockResolvedValue(
      results([
        {
          custom_id: '1',
          result: {
            type: 'succeeded',
            message: { ...message({}), content: [{ type: 'text', text: 'not json' }] },
          },
        },
      ]),
    );
    await worker.runJob({ ...state.job });
    expect(vi.mocked(claude.createClaudeBatch).mock.calls[0][0]).toHaveLength(1); // t2 was not sent
    expect(state.finished.find((f) => f.p_item === 2)).toMatchObject({
      p_status: 'skipped',
      p_result: 'old',
    });
    expect(state.finished.find((f) => f.p_item === 1)).toMatchObject({ p_status: 'failed' });
    expect(cat.saveGeneratedArticle).not.toHaveBeenCalled();
  });

  it('a cancel while the prompts are being built sends nothing and frees every title', async () => {
    setup(3);
    vi.mocked(cat.buildGenerateRequest).mockImplementation(async (id) => {
      if (id === 't3') state.job.status = 'cancelled';
      return ready(id);
    });
    await worker.runJob({ ...state.job });
    expect(claude.createClaudeBatch).not.toHaveBeenCalled();
    expect(state.items.map((i) => i.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    expect(state.titlesReset).toEqual([[['t1', 't2', 't3'], { status: 'pending' }]]);
    expect(state.job.status).toBe('cancelled');
  });

  it('a pause while the prompts are being built sends nothing and keeps the items for Resume', async () => {
    setup(2);
    vi.mocked(cat.buildGenerateRequest).mockImplementation(async (id) => {
      state.job.status = 'paused';
      return ready(id);
    });
    await worker.runJob({ ...state.job });
    expect(claude.createClaudeBatch).not.toHaveBeenCalled();
    expect(state.items.every((i) => i.status === 'pending')).toBe(true);
    expect(state.titlesReset).toHaveLength(0);
  });

  it('a cancel in the moment the batch is sent cancels it at Claude too', async () => {
    setup(2);
    vi.mocked(claude.createClaudeBatch).mockImplementation(async () => {
      state.job.status = 'cancelled';
      return { id: 'b9', processing_status: 'in_progress' };
    });
    await worker.runJob({ ...state.job });
    expect(claude.cancelClaudeBatch).toHaveBeenCalledWith('b9');
    expect(claude.getClaudeBatch).not.toHaveBeenCalled();
    expect(state.job.batch_id).toBe(null);
    expect(state.items.every((i) => i.status === 'cancelled')).toBe(true);
    expect(state.titlesReset).toHaveLength(1);
  });
});
