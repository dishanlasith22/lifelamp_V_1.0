import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

// 0016: title-based jobs, catalog articles + translations, mirror into articles_library, feed.
async function seedCatalog(db) {
  const {
    rows: [c],
  } = await db.query(`insert into categories (code, name_en, sort_order)
    values ('01', 'Universe and Space', 1) returning id`);
  const {
    rows: [s],
  } = await db.query(
    `insert into subcategories (category_id, code, name_en, sort_order)
    values ($1, '1.1', 'Big Bang Basics', 1) returning id`,
    [c.id],
  );
  await db.query(
    `insert into article_titles (subcategory_id, title, sort_order) values
    ($1, 'What Was the Big Bang?', 1), ($1, 'How Old Is the Universe?', 2), ($1, 'Cosmic Inflation', 3)`,
    [s.id],
  );
  await db.query('select sync_title_catalog()');
  await db.query('select sync_topic_lesson_titles()');
  const { rows: titles } = await db.query(
    'select id, title from article_titles where subcategory_id = $1 order by sort_order',
    [s.id],
  );
  return { categoryId: c.id, subId: s.id, titles };
}

const article = (t, c, extra = {}) => ({
  title_id: t.id,
  category_id: c.categoryId,
  subcategory_id: c.subId,
  slug: `s-${t.id}`,
  title: t.title,
  summary: 'A short summary.',
  body_md: 'Body text.',
  theory_name: 'Big Bang theory',
  discipline: 'science',
  source_refs: JSON.stringify([{ title: 'Cosmos', author_or_org: 'Sagan', type: 'book' }]),
  confidence: 'high',
  quiz: JSON.stringify([{ q: 'Q?', options: ['a', 'b'], answer_index: 0, explain: 'x' }]),
  action_step: 'Look up.',
  status: 'published',
  ...extra,
});
async function insertArticle(db, a) {
  const cols = Object.keys(a);
  const {
    rows: [r],
  } = await db.query(
    `insert into articles (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    Object.values(a),
  );
  return r.id;
}

describe('0016 studio jobs', () => {
  let db;
  let cat;
  beforeAll(async () => {
    db = await createTestDb();
    cat = await seedCatalog(db);
  }, 120000);

  it('queues only titles that are not done, claims, finishes and completes the job', async () => {
    const ids = cat.titles.map((t) => t.id);
    const {
      rows: [{ r }],
    } = await db.query(`select studio_create_generate_job(null, $1::uuid[], 'm', 2, 150, 300, 0.01) as r`, [
      ids,
    ]);
    expect(r.total).toBe(3);
    // The same titles cannot be queued twice while the first job holds them.
    const {
      rows: [{ r: again }],
    } = await db.query(`select studio_create_generate_job(null, $1::uuid[], 'm', 2, 150, 300, 0.01) as r`, [
      ids,
    ]);
    expect(again).toMatchObject({ job_id: null, total: 0, skipped: 3 });

    // A queued job hands out nothing until it is running.
    const none = await db.query('select * from studio_claim_items($1, 2)', [r.job_id]);
    expect(none.rows).toHaveLength(0);
    await db.query(`update generation_jobs set status = 'running' where id = $1`, [r.job_id]);
    const { rows: claimed } = await db.query('select * from studio_claim_items($1, 2)', [r.job_id]);
    expect(claimed.map((x) => x.position)).toEqual([1, 2]);
    const { rows: gen } = await db.query(`select status from article_titles where id = $1`, [
      claimed[0].title_id,
    ]);
    expect(gen[0].status).toBe('generating');

    const aId = await insertArticle(db, article(cat.titles[0], cat));
    await db.query(`select studio_finish_item($1, 'done', null, $2, 100, 200, 0.001)`, [claimed[0].id, aId]);
    await db.query(`select studio_finish_item($1, 'failed', 'boom', null, 0, 0, 0)`, [claimed[1].id]);
    const { rows: t } = await db.query(
      'select status, article_id, error from article_titles order by sort_order',
    );
    expect(t[0]).toMatchObject({ status: 'done', article_id: aId });
    expect(t[1]).toMatchObject({ status: 'failed', error: 'boom' });

    const {
      rows: [last],
    } = await db.query('select * from studio_claim_items($1, 5)', [r.job_id]);
    await db.query(`select studio_finish_item($1, 'skipped', null, null, 0, 0, 0)`, [last.id]);
    const {
      rows: [job],
    } = await db.query('select * from generation_jobs where id = $1', [r.job_id]);
    expect(job).toMatchObject({
      status: 'completed',
      done: 3,
      created_count: 1,
      failed_count: 1,
      skipped_count: 1,
    });
    expect(Number(job.input_tokens)).toBe(100);

    // Retry failed: only the failed item goes back, the job is queued again.
    const {
      rows: [{ r: retry }],
    } = await db.query('select studio_retry_failed($1) as r', [r.job_id]);
    expect(retry.retried).toBe(1);
    const {
      rows: [job2],
    } = await db.query('select status, done, failed_count from generation_jobs where id = $1', [r.job_id]);
    expect(job2).toMatchObject({ status: 'queued', done: 2, failed_count: 0 });
    const { rows: t2 } = await db.query('select status from article_titles order by sort_order');
    expect(t2.map((x) => x.status)).toEqual(['done', 'queued', 'pending']);

    // Cancel returns queued titles to the pool (the retry cleared the old error, so: pending).
    await db.query('select studio_cancel_job($1)', [r.job_id]);
    const { rows: t3 } = await db.query('select status from article_titles order by sort_order');
    expect(t3.map((x) => x.status)).toEqual(['done', 'pending', 'pending']);

    // A done title is never queued again.
    const {
      rows: [{ r: r3 }],
    } = await db.query(`select studio_create_generate_job(null, $1::uuid[], 'm', 1, 150, 300, null) as r`, [
      ids,
    ]);
    expect(r3.total).toBe(2);
  });

  it('recovers running items after a restart', async () => {
    const {
      rows: [j],
    } = await db.query(
      `select id from generation_jobs where status = 'queued' order by created_at desc limit 1`,
    );
    await db.query(`update generation_jobs set status = 'running' where id = $1`, [j.id]);
    const { rows: claimed } = await db.query('select * from studio_claim_items($1, 1)', [j.id]);
    expect(claimed).toHaveLength(1);
    const {
      rows: [{ n }],
    } = await db.query('select studio_recover() as n');
    expect(n).toBe(1);
    const {
      rows: [it],
    } = await db.query('select status from generation_job_items where id = $1', [claimed[0].id]);
    expect(it.status).toBe('pending');
    const {
      rows: [t],
    } = await db.query('select status from article_titles where id = $1', [claimed[0].title_id]);
    expect(t.status).toBe('queued');
  });
});

describe('0016 catalog articles, translations and the feed mirror', () => {
  let db;
  let cat;
  beforeAll(async () => {
    db = await createTestDb();
    cat = await seedCatalog(db);
  }, 120000);

  it('mirrors articles both ways and serves them to every band', async () => {
    const id = await insertArticle(db, article(cat.titles[0], cat));
    const {
      rows: [m],
    } = await db.query('select * from articles_library where id = $1', [id]);
    expect(m).toMatchObject({
      age_group_id: null,
      catalog_mirror: true,
      status: 'approved',
      language: 'en',
      lesson_index: 1,
      country: 'GLOBAL',
      topic_key: 'big_bang_basics',
    });

    // Translation of a published master: mirrored with translated_from_id.
    const {
      rows: [tr],
    } = await db.query(
      `insert into article_translations (article_id, lang_code, title, summary, body_md, status)
      values ($1, 'si', 'මහා පිපිරුම', 'සාරාංශය', 'අන්තර්ගතය', 'published') returning id`,
      [id],
    );
    const {
      rows: [mt],
    } = await db.query('select translated_from_id, language, status from articles_library where id = $1', [
      tr.id,
    ]);
    expect(mt).toMatchObject({ translated_from_id: id, language: 'si', status: 'approved' });

    // The review queue (articles_library) sends the master back to draft → catalog + translation follow.
    await db.query(`update articles_library set status = 'draft' where id = $1`, [id]);
    const {
      rows: [a],
    } = await db.query('select status from articles where id = $1', [id]);
    expect(a.status).toBe('draft');
    const {
      rows: [t],
    } = await db.query('select status from article_translations where id = $1', [tr.id]);
    expect(t.status).toBe('draft');
    const {
      rows: [mt2],
    } = await db.query('select status from articles_library where id = $1', [tr.id]);
    expect(mt2.status).toBe('draft');

    // Edits in the studio flow to the mirror.
    await db.query(`update articles set status = 'published', summary = 'New summary.' where id = $1`, [id]);
    const {
      rows: [m2],
    } = await db.query('select status, summary from articles_library where id = $1', [id]);
    expect(m2).toMatchObject({ status: 'approved', summary: 'New summary.' });

    // Any user on the category, whatever their band, gets lesson 1 from the catalog article.
    const {
      rows: [ag],
    } = await db.query(`select id from age_groups where key = '45-54'`);
    const {
      rows: [u],
    } = await db.query(
      `insert into users (pi_uid, pi_username, age_group_id, country, preferred_language)
      values ('u1', 'u1', $1, 'LK', 'en') returning id`,
      [ag.id],
    );
    const {
      rows: [lc],
    } = await db.query(`select id from life_categories where key = 'universe_and_space'`);
    await db.query(
      `insert into user_categories (user_id, category_id, slot_source) values ($1, $2, 'free')`,
      [u.id, lc.id],
    );
    const {
      rows: [c1],
    } = await db.query(`select * from feed_candidates($1, current_date)`, [u.id]);
    expect(c1).toMatchObject({ topic_key: 'big_bang_basics', lesson_index: 1, article_id: id });

    // A Tamil reader: no Tamil article yet → the English catalog article is the master to translate.
    await db.query(`update users set preferred_language = 'ta' where id = $1`, [u.id]);
    const {
      rows: [c2],
    } = await db.query(`select * from feed_candidates($1, current_date)`, [u.id]);
    expect(c2).toMatchObject({ article_id: null, master_id: id, existing_status: null });
  });

  it('dashboard counts', async () => {
    const { rows: cats } = await db.query('select * from studio_category_counts()');
    expect(cats[0]).toMatchObject({ code: '01', titles: 3, published: 1, pending: 3 });
    expect(cats[0].translations).toEqual({ si: 1 });
    const { rows: subs } = await db.query('select * from studio_subcategory_counts($1, $2)', [
      cat.categoryId,
      'si',
    ]);
    expect(subs[0]).toMatchObject({ titles: 3, articles: 1, translated: 1 });
    const {
      rows: [{ t }],
    } = await db.query('select studio_totals() as t');
    expect(t).toMatchObject({ titles: 3, articles: 1, published: 1 });
    expect(t.languages.find((l) => l.code === 'si')).toMatchObject({ published: 1 });
  });

  it('translate jobs skip already translated articles', async () => {
    const {
      rows: [a],
    } = await db.query('select id from articles limit 1');
    const {
      rows: [{ r }],
    } = await db.query(`select studio_create_translate_job(null, 'si', $1::uuid[], 'm', 3, null) as r`, [
      [a.id],
    ]);
    expect(r.total).toBe(0);
    const {
      rows: [{ r: ta }],
    } = await db.query(`select studio_create_translate_job(null, 'ta', $1::uuid[], 'm', 3, null) as r`, [
      [a.id],
    ]);
    expect(ta.total).toBe(1);
    await expect(
      db.query(`select studio_create_translate_job(null, 'en', $1::uuid[], 'm', 3, null)`, [[a.id]]),
    ).rejects.toThrow(/BAD_LANGUAGE/);
  });
});
