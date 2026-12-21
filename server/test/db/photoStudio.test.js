import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0033: Photo studio (AI photos per catalog article, RunPod jobs).
let db;
let cat;
let ids;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const err = (p) => p.then(() => null).catch((e) => e.message);
const AI_URL = (id) => `https://x.supabase.co/storage/v1/object/public/article-images/${id}/a.jpg`;
const PARAMS = JSON.stringify({
  endpoint: 'black-forest-labs-flux-1-schnell',
  width: 1024,
  height: 576,
  est_cost_usd: 0.0014,
});

beforeAll(async () => {
  db = await createTestDb();
  cat = (
    await one(`insert into categories (code, name_en, sort_order) values ('01', 'Universe', 1) returning id`)
  ).id;
  const sub = (
    await one(
      `insert into subcategories (category_id, code, name_en, sort_order) values ($1, '1.1', 'Big Bang', 1) returning id`,
      [cat],
    )
  ).id;
  await db.query(
    `insert into article_titles (subcategory_id, title, sort_order) values ($1, 'A', 1), ($1, 'B', 2), ($1, 'C', 3)`,
    [sub],
  );
  await db.query('select sync_title_catalog()');
  await db.query('select sync_topic_lesson_titles()');
  const titles = await q(
    `select id, title from article_titles where subcategory_id = $1 order by sort_order`,
    [sub],
  );
  ids = [];
  for (const t of titles) {
    ids.push(
      (
        await one(
          `insert into articles (title_id, category_id, subcategory_id, slug, title, summary, body_md, theory_name,
             discipline, source_refs, confidence, status, image_prompt)
           values ($1, $2, $3, $6, $4, 's', 'b', 'th', 'science', '[]', 'high', 'published', $5) returning id`,
          [
            t.id,
            cat,
            sub,
            t.title,
            t.title === 'A' ? 'A wide shot of the night sky over a quiet field.' : null,
            `s-${t.id}`,
          ],
        )
      ).id,
    );
  }
}, 120_000);

describe('0033 photo studio', () => {
  it('accepts AI photos only from our bucket', async () => {
    const bad = await err(
      db.query(
        `insert into article_photos (article_id, position, provider, provider_photo_id, url, photographer)
         values ($1, 1, 'ai', 'p', 'https://evil.example.com/x.jpg', 'LifeLamp AI')`,
        [ids[2]],
      ),
    );
    expect(bad).toMatch(/article_photos_url_check/);
    await db.query(
      `insert into article_photos (article_id, position, provider, provider_photo_id, url, photographer)
       values ($1, 1, 'ai', 'p', $2, 'LifeLamp AI')`,
      [ids[2], AI_URL(ids[2])],
    );
  });

  it('counts per category and filters the article list', async () => {
    const c = (await q(`select * from photo_studio_categories()`)).find((r) => r.id === cat);
    expect(c).toMatchObject({ articles: 3, with_ai: 1, with_photo: 1, with_prompt: 1 });
    const list = async (f) =>
      (await q(`select * from photo_studio_articles($1, null, $2, null, 50, 0)`, [cat, f])).map(
        (r) => r.title,
      );
    expect(await list('no_ai')).toEqual(['A', 'B']);
    expect(await list('ai')).toEqual(['C']);
    expect(await list('no_prompt')).toEqual(['B', 'C']);
    expect(await list('all')).toHaveLength(3);
    const [first] = await q(`select * from photo_studio_articles($1, null, 'all', 'b', 1, 0)`, [cat]);
    expect(first.title).toBe('B');
    expect(Number(first.total)).toBe(1);
  });

  it('creates a job by filter, never twice for the same article, and finishes it', async () => {
    const job = await one(`select * from photo_create_job(null, $1, null, 'no_ai', $2::jsonb, 100)`, [
      cat,
      PARAMS,
    ]);
    expect(job.total).toBe(2);
    expect(Number(job.est_cost_usd)).toBeCloseTo(0.0028, 6);
    expect(
      await err(db.query(`select photo_create_job(null, $1, null, 'no_ai', $2::jsonb, 100)`, [cat, PARAMS])),
    ).toMatch(/NOTHING_TO_DO/);
    expect(
      (await q(`select in_job from photo_studio_articles($1, null, 'no_ai', null, 50, 0)`, [cat])).every(
        (r) => r.in_job,
      ),
    ).toBe(true);

    await db.query(`update photo_jobs set status = 'running' where id = $1`, [job.id]);
    const [a] = await q(`select * from photo_claim_items($1, 1)`, [job.id]);
    expect(a.status).toBe('running');
    expect(a.attempts).toBe(1);
    const mid = await one(`select * from photo_finish_item($1, 'done', 0.0025, 'p', $2, null)`, [
      a.id,
      AI_URL(ids[0]),
    ]);
    expect(mid).toMatchObject({ done: 1, saved: 1, status: 'running' });

    const [b] = await q(`select * from photo_claim_items($1, 5)`, [job.id]);
    expect(await one(`select photo_recover() as n`)).toEqual({ n: 1 }); // a restart puts it back
    const [b2] = await q(`select * from photo_claim_items($1, 5)`, [job.id]);
    expect(b2.id).toBe(b.id);
    const end = await one(`select * from photo_finish_item($1, 'failed', 0, 'p', null, 'boom')`, [b2.id]);
    expect(end).toMatchObject({ status: 'completed', done: 2, failed: 1 });
    expect(Number(end.cost_usd)).toBeCloseTo(0.0025, 6);

    const s = await one(`select photo_studio_summary() as s`);
    expect(s.s.all.images).toBe(1);
    const [row] = await q(`select last_error from photo_studio_articles($1, null, 'no_prompt', 'b', 5, 0)`, [
      cat,
    ]);
    expect(row.last_error).toBe('boom');
  });

  it('refuses too many articles and picked ids outside the category', async () => {
    expect(
      await err(db.query(`select photo_create_job(null, $1, null, 'all', $2::jsonb, 1)`, [cat, PARAMS])),
    ).toMatch(/TOO_MANY/);
    const other = (
      await one(`insert into categories (code, name_en, sort_order) values ('02', 'Other', 2) returning id`)
    ).id;
    expect(
      await err(
        db.query(`select photo_create_job(null, $1, $2::uuid[], null, $3::jsonb, 10)`, [
          other,
          [ids[0]],
          PARAMS,
        ]),
      ),
    ).toMatch(/NOTHING_TO_DO/);
  });

  it('lists new published articles with a prompt and no photo for automatic jobs', async () => {
    await db.query(`delete from article_photos where article_id = $1`, [ids[2]]);
    await db.query(
      `update articles set image_prompt = 'A calm close-up of hands planting a small tree.' where id = $1`,
      [ids[2]],
    );
    const r = (await q(`select * from photo_auto_candidates(10)`)).map((x) => x.article_id);
    expect(r).toContain(ids[2]);
    expect(r).not.toContain(ids[1]); // no prompt yet
  });

  it('0037: Personal growth lessons (chat, no catalog row) are listed, picked and photographed', async () => {
    const GROWTH = '00000000-0000-4000-8000-00000000a001';
    const band = (await one(`select id from age_groups where active order by min_age limit 1`)).id;
    const lesson = async (status, extra = '') =>
      (
        await one(
          `insert into articles_library (age_group_id, topic_key, feed_type, country, language, lesson_index, title, summary,
             body_md, theory_name, discipline, source_refs, confidence, status${extra ? ', translated_from_id' : ''})
           values ('${band}', 'anger_management', 'weakness', 'GLOBAL', 'en', $1, $2, 's', 'b', 'th', 'psychology', '[]',
                   'high', $3${extra ? ', $4' : ''}) returning id`,
          extra
            ? [Math.floor(Math.random() * 1e6), `L ${status}`, status, extra]
            : [Math.floor(Math.random() * 1e6), `L ${status}`, status],
        )
      ).id;
    const pgRow = async () =>
      (await q(`select * from photo_studio_categories()`)).find((r) => r.id === GROWTH);
    const before = await pgRow(); // the seed's hand-written demo lessons are non-catalog lessons too
    const approved = await lesson('approved');
    const draft = await lesson('draft');
    const rejected = await lesson('rejected');
    const translation = await lesson('approved', approved);

    expect(await pgRow()).toMatchObject({
      code: 'PG',
      articles: before.articles + 2,
      with_ai: before.with_ai,
    });
    // Catalog mirrors are not Personal growth lessons; catalog counts are unchanged.
    expect((await q(`select * from photo_studio_categories()`)).find((r) => r.id === cat).articles).toBe(3);

    const list = await q(`select * from photo_studio_articles($1, null, 'all', null, 50, 0)`, [GROWTH]);
    expect(list.map((r) => r.id)).toEqual(expect.arrayContaining([approved, draft]));
    expect(list.find((r) => r.id === approved)).toMatchObject({
      status: 'published',
      sub_code: 'anger_management',
    });
    for (const id of [rejected, translation]) expect(list.map((r) => r.id)).not.toContain(id);

    // By filter: the two new lessons and the demo ones (none has an AI photo).
    const job = await one(`select * from photo_create_job(null, $1, null, 'no_ai', $2::jsonb, 100)`, [
      GROWTH,
      PARAMS,
    ]);
    expect(job).toMatchObject({ source: 'growth', category_id: null, total: before.articles + 2 });
    const inJob = (await q(`select article_id from photo_job_items where job_id = $1`, [job.id])).map(
      (r) => r.article_id,
    );
    expect(inJob).toEqual(expect.arrayContaining([approved, draft]));
    expect(inJob).not.toContain(rejected);
    // A lesson waiting in that job is not picked twice; a single "make photo now" job works by id once it is free.
    expect(
      await err(
        db.query(`select photo_create_job(null, null, $1::uuid[], null, $2::jsonb, 10)`, [
          [approved],
          PARAMS,
        ]),
      ),
    ).toMatch(/NOTHING_TO_DO/);
    await db.query(`update photo_jobs set status = 'cancelled' where id = $1`, [job.id]);
    const single = await one(`select * from photo_create_job(null, null, $1::uuid[], null, $2::jsonb, 10)`, [
      [approved],
      PARAMS,
    ]);
    expect(single).toMatchObject({ source: 'catalog', total: 1 });
    await db.query(`update photo_jobs set status = 'cancelled' where id = $1`, [single.id]);
    await db.query(`update photo_job_items set status = 'skipped' where job_id in ($1, $2)`, [
      job.id,
      single.id,
    ]);

    // Automatic photos: approved lessons without any photo (their description is written when the photo is made).
    const auto = (await q(`select * from photo_auto_candidates(50)`)).map((x) => x.article_id);
    expect(auto).toContain(approved);
    expect(auto).not.toContain(draft);

    await db.query(
      `insert into article_photos (article_id, position, provider, provider_photo_id, url, photographer)
       values ($1, 1, 'ai', 'p', $2, 'LifeLamp AI')`,
      [approved, AI_URL(approved)],
    );
    expect((await pgRow()).with_ai).toBe(before.with_ai + 1);
  });
});
