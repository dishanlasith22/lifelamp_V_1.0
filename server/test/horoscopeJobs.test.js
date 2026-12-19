import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useTestConfig } from './helpers/testConfig.js';
import { fakeDb, hasOp, opArg } from './helpers/fakeDb.js';
import { computeChart } from '../src/services/astro/chart.js';
import { TRAIT_KEYS, TRAITS_VERSION } from '../src/services/astro/traits.js';

useTestConfig();

let fake;
let user;
let chartRow;
let life;
let target;
let growth;
let rpcTopics;
let targetWrites;
vi.mock('../src/db.js', () => ({ db: () => fake.client }));
vi.mock('../src/services/settingsService.js', () => ({
  getSetting: vi.fn(async (k, d) => (k === 'horoscope_enabled' ? true : d)),
}));
vi.mock('../src/services/userService.js', () => ({
  getUserById: vi.fn(async () => user),
  updateUser: vi.fn(async () => {}),
}));

const { getMyJobs, getJobMatch, setJobTarget } = await import('../src/services/horoscopeJobsService.js');
const { TERMS_VERSION } = await import('../src/services/horoscopeService.js');

const chart = computeChart({
  date: { year: 1990, month: 10, day: 3 },
  time: { hour: 6, minute: 0 },
  timeAccuracy: 'exact',
  place: { lat: 6.93, lon: 79.85, timezone: 'Asia/Colombo' },
});
const JOBS = [
  {
    key: 'teacher',
    labels: { en: 'Teacher' },
    traits: { patience: 3, speech: 2 },
    fields: ['teaching'],
    work_styles: ['people'],
    sort_order: 1,
  },
  {
    key: 'mechanic',
    labels: { en: 'Mechanic' },
    traits: { skill: 3, hard_work: 2 },
    fields: ['engineering'],
    work_styles: ['hands_on'],
    sort_order: 2,
  },
];
// Every trait weak (2): all needed traits are gaps.
const traitRows = TRAIT_KEYS.map((k) => ({ trait: k, rating: 2, rules_version: TRAITS_VERSION }));

beforeEach(() => {
  user = { id: 'u1', role: 'user', status: 'active' };
  chartRow = { chart, terms_version: TERMS_VERSION };
  life = [];
  target = null;
  growth = [];
  rpcTopics = null;
  targetWrites = [];
  fake = fakeDb({
    tables: {
      horoscope_charts: (ops) => ({ data: chartRow ? (hasOp(ops, 'select') ? { ...chartRow, user_id: 'u1' } : null) : null }),
      horoscope_traits: () => ({ data: traitRows }),
      horoscope_career: () => ({ data: null }),
      job_profiles: (ops) => {
        const k = opArg(ops, 'eq', 'key');
        return { data: k ? (JOBS.find((j) => j.key === k) ?? null) : JOBS };
      },
      user_life_traits: () => ({ data: life }),
      user_job_targets: (ops) => {
        if (hasOp(ops, 'upsert') || hasOp(ops, 'delete')) {
          targetWrites.push(ops[0]);
          return { data: null };
        }
        return { data: target ? { job_key: target } : null };
      },
      taxonomy_topics: (ops) => {
        const keys = opArg(ops, 'in', 'topic_key') ?? [];
        return { data: keys.map((k) => ({ topic_key: k, labels: { en: k } })) };
      },
      user_growth_keys: (ops) => (opArg(ops, 'eq', 'source') === 'job' ? { data: (rpcTopics ?? []).map((k) => ({ topic_key: k })) } : { data: growth }),
    },
    rpc: {
      save_job_growth_keys: (args) => {
        rpcTopics = args.p_topics;
        return { data: args.p_topics.length, error: null };
      },
    },
  });
});

describe('getMyJobs', () => {
  it('no chart → null', async () => {
    chartRow = null;
    expect(await getMyJobs('u1')).toEqual({ jobs: null });
  });

  it('ranks jobs with three parts and feeds the best jobs’ gaps (auto limit 2)', async () => {
    const { jobs } = await getMyJobs('u1');
    expect(jobs.all.map((j) => j.key)).toEqual(['teacher', 'mechanic']);
    expect(jobs.top).toHaveLength(2);
    for (const j of jobs.top) {
      expect(j.parts.traits).toBe(25); // every needed trait is "weak"
      expect(j.parts.life).toBe(null); // nothing from chat
    }
    expect(jobs.lifeTraits).toBe(0);
    expect(jobs.limits).toEqual({ target: 3, auto: 2 });
    expect(rpcTopics).toHaveLength(2);
    expect(jobs.lessons.map((l) => l.topicKey)).toEqual(rpcTopics);
  });

  it('the chosen job’s gaps come first (target limit 3), then the auto ones', async () => {
    target = 'teacher';
    await getMyJobs('u1');
    // teacher gaps: patience (w3) → anger_management, speech (w2) → public_speaking, then second topics.
    expect(rpcTopics.slice(0, 3)).toEqual(['anger_management', 'public_speaking', 'emotional_regulation']);
    expect(rpcTopics.length).toBe(5);
  });

  it('never feeds topics the user already has from chat / stars or muted', async () => {
    target = 'teacher';
    growth = [
      { topic_key: 'anger_management', source: 'chat', muted: false, deleted_at: null },
      { topic_key: 'public_speaking', source: 'job', muted: true, deleted_at: null },
    ];
    await getMyJobs('u1');
    expect(rpcTopics).not.toContain('anger_management');
    expect(rpcTopics).not.toContain('public_speaking');
  });

  it('feeds nothing when the current terms were not accepted', async () => {
    chartRow = { chart, terms_version: 'old' };
    const { jobs } = await getMyJobs('u1');
    expect(rpcTopics).toBe(null);
    expect(jobs.feed).toBe(false);
  });

  it('uses real-life traits from chat', async () => {
    life = [{ trait: 'people', value: 2 }];
    const { jobs } = await getMyJobs('u1');
    expect(jobs.top.find((j) => j.key === 'teacher').parts.life).toBe(100);
    expect(jobs.top.find((j) => j.key === 'mechanic').parts.life).toBe(null);
  });
});

describe('getJobMatch / setJobTarget', () => {
  it('detail of one job; unknown job → 404', async () => {
    const { match } = await getJobMatch('u1', 'teacher');
    expect(match.parts.traits.rows.map((r) => r.trait)).toEqual(['patience', 'speech']);
    expect(match.gaps).toEqual(['patience', 'speech']);
    await expect(getJobMatch('u1', 'pilot')).rejects.toMatchObject({ status: 404 });
    await expect(getJobMatch('u1', 'Bad Key!')).rejects.toThrow();
  });

  it('sets and clears the chosen job; refuses an unknown job', async () => {
    await setJobTarget('u1', { jobKey: 'mechanic' });
    expect(targetWrites[0][0]).toBe('upsert');
    await setJobTarget('u1', { jobKey: null });
    expect(targetWrites[1][0]).toBe('delete');
    await expect(setJobTarget('u1', { jobKey: 'astronaut' })).rejects.toMatchObject({ status: 404 });
  });

  it('the page is closed when My Stars is off for this user', async () => {
    const s = await import('../src/services/settingsService.js');
    s.getSetting.mockImplementation(async (k, d) => (k === 'horoscope_enabled' ? false : d));
    await expect(getMyJobs('u1')).rejects.toMatchObject({ code: 'FEATURE_OFF' });
    s.getSetting.mockImplementation(async (k, d) => (k === 'horoscope_enabled' ? true : d));
  });
});
