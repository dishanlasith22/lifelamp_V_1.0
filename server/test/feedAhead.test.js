import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb } from './helpers/fakeDb.js';

useTestConfig({ GEMINI_MODEL_ARTICLE: 'art-model', GEMINI_MODEL_CHAT: 'chat-model' });

let fake;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
const settings = {};
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => settings[k] ?? d),
  getSettings: vi.fn(async () => settings),
}));
vi.mock('../src/services/admin/studioWorker.js', () => ({ kickStudioWorker: vi.fn() }));

const { runFeedAhead } = await import('../src/jobs/feedAheadJob.js');
const { kickStudioWorker } = await import('../src/services/admin/studioWorker.js');

function makeDb({ open = false, last = null, plan = [] } = {}) {
  const created = [];
  const updates = [];
  fake = fakeDb({
    tables: {
      generation_jobs: (ops) => {
        if (ops.some((o) => o[0] === 'update')) {
          updates.push(ops.find((o) => o[0] === 'update')[1]);
          return { data: null };
        }
        if (ops.some((o) => o[0] === 'single')) return { data: { params: { titles: 1 } } };
        if (ops.some((o) => o[0] === 'order')) return { data: last ? [last] : [] };
        return { data: open ? [{ id: 'j0', status: 'running', ...open }] : [] };
      },
      ai_call_log: () => ({ data: [] }),
      ai_model_pricing: () => ({ data: null }),
    },
    rpc: {
      feed_ahead_plan: () => ({ data: plan }),
      studio_create_generate_job: (a) => {
        created.push(['generate', a]);
        return { data: { job_id: `g${created.length}`, total: a.p_title_ids.length } };
      },
      studio_create_translate_job: (a) => {
        created.push(['translate', a]);
        return { data: { job_id: `t${created.length}`, total: a.p_article_ids.length } };
      },
    },
  });
  return { created, updates };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(settings)) delete settings[k];
});

describe('feed ahead job (0030)', () => {
  it('queues one generate job and one translate job per language, tagged as automatic', async () => {
    const { created, updates } = makeDb({
      plan: [
        { kind: 'generate', lang: 'en', item_id: 't1' },
        { kind: 'generate', lang: 'en', item_id: 't2' },
        { kind: 'translate', lang: 'si', item_id: 'a1' },
        { kind: 'translate', lang: 'ta', item_id: 'a1' },
      ],
    });
    const r = await runFeedAhead();
    expect(r.jobs).toHaveLength(3);
    expect(created.map(([t, a]) => [t, a.p_lang ?? 'en', a.p_title_ids ?? a.p_article_ids])).toEqual([
      ['generate', 'en', ['t1', 't2']],
      ['translate', 'si', ['a1']],
      ['translate', 'ta', ['a1']],
    ]);
    expect(created[0][1].p_actor).toBeNull();
    expect(updates.every((u) => u.params.auto === 'feed_ahead')).toBe(true);
    expect(kickStudioWorker).toHaveBeenCalled();
  });

  it('does nothing while switched off, under the kill switch, or while an automatic job is still open', async () => {
    makeDb({ plan: [{ kind: 'generate', lang: 'en', item_id: 't1' }] });
    settings.feed_ahead_enabled = false;
    expect(await runFeedAhead()).toEqual({ skipped: 'off' });
    settings.feed_ahead_enabled = true;
    settings.ai_kill_switch = true;
    expect(await runFeedAhead()).toEqual({ skipped: 'kill_switch' });
    settings.ai_kill_switch = false;
    const { created } = makeDb({ open: true, plan: [{ kind: 'generate', lang: 'en', item_id: 't1' }] });
    expect(await runFeedAhead()).toEqual({ skipped: 'job_open' });
    expect(created).toHaveLength(0);
  });

  it('puts a job the worker paused by itself back in the queue, but not one an admin paused', async () => {
    const plan = [{ kind: 'generate', lang: 'en', item_id: 't1' }];
    let d = makeDb({
      open: { status: 'paused', paused_reason: 'Claude did not accept the batch (400)' },
      plan,
    });
    expect(await runFeedAhead()).toEqual({ resumed: 1 });
    expect(d.updates).toEqual([{ status: 'queued', paused_reason: null }]);
    expect(d.created).toHaveLength(0);
    d = makeDb({ open: { status: 'paused', paused_reason: 'Paused by an admin' }, plan });
    expect(await runFeedAhead()).toEqual({ skipped: 'job_open' });
    expect(d.updates).toHaveLength(0);
  });

  it('waits a day after a job in which every article failed', async () => {
    const plan = [{ kind: 'generate', lang: 'en', item_id: 't1' }];
    const ago = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
    makeDb({ last: { id: 'x', done: 0, failed: 100, finished_at: ago(2) }, plan });
    expect(await runFeedAhead()).toEqual({ skipped: 'last_job_failed' });
    makeDb({ last: { id: 'x', done: 0, failed: 100, finished_at: ago(25) }, plan });
    expect((await runFeedAhead()).jobs).toHaveLength(1);
    makeDb({ last: { id: 'x', done: 90, failed: 10, finished_at: ago(1) }, plan });
    expect((await runFeedAhead()).jobs).toHaveLength(1);
  });
});
