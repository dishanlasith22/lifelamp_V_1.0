import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const err = (p) =>
  p.then(
    () => null,
    (e) => e.message,
  );

async function user({ country = 'LK', points = 0, status = 'active', role = 'user' } = {}) {
  const u = (
    await one(
      `insert into users (pi_uid, pi_username, country, region, status, role, timezone)
       values (gen_random_uuid()::text, 'a_' || substr(md5(random()::text),1,10), $1, 'LK-11', $2, $3, 'UTC') returning id`,
      [country, status, role],
    )
  ).id;
  await db.query(`insert into point_wallets (user_id, balance) values ($1, $2)`, [u, points]);
  return u;
}
const intent = async (u, title) =>
  (
    await one(
      `select (insert_intent($1, 'offer', 'item', 'books', $2, 'desc', 'u/p.jpg', 'approved', '{}', false)).id as id`,
      [u, title],
    )
  ).id;

async function room(a, b) {
  const need = (
    await one(
      `select (insert_intent($1, 'need', 'item', 'books', 'Need books', null, null, 'approved', '{}', false)).id as id`,
      [a],
    )
  ).id;
  const offer = await intent(b, 'Books to give');
  const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need, offer])).id;
  const r = await one(`select accept_match_request($1, $2) as r`, [b, req]);
  return r.r.room_id;
}

beforeAll(async () => {
  db = await createTestDb();
  await db.query(`update app_settings set value = '100' where key = 'intents_per_day'`);
}, 120_000);

describe('resolve_report', () => {
  it('dismissing a message report unfreezes the room back to its previous status', async () => {
    const a = await user({ points: 50 });
    const b = await user();
    const rm = await room(a, b);
    await db.query(`select finish_match_room($1, $2, 'complete')`, [a, rm]);
    const msg = (
      await one(
        `insert into match_messages (room_id, sender_id, content) values ($1, $2, 'hi') returning id`,
        [rm, b],
      )
    ).id;
    await db.query(`select report_target($1, 'match_message', $2, 'harassment', null)`, [a, String(msg)]);
    expect(await one(`select status, frozen_from from match_rooms where id = $1`, [rm])).toEqual({
      status: 'frozen',
      frozen_from: 'completed',
    });
    const rep = (await one(`select id from reports where target_id = $1`, [String(msg)])).id;
    const mod = await user({ role: 'moderator' });
    const r = await one(`select resolve_report($1, $2, 'dismiss') as r`, [mod, rep]);
    expect(r.r).toMatchObject({ resolved: 1, status: 'dismissed' });
    expect((await one(`select status from match_rooms where id = $1`, [rm])).status).toBe('completed');
    expect(await err(db.query(`select resolve_report($1, $2, 'dismiss')`, [mod, rep]))).toBe(
      'REPORT_ALREADY_RESOLVED',
    );
    expect(
      (
        await one(`select count(*)::int n from audit_log where action = 'report.dismiss' and actor_id = $1`, [
          mod,
        ])
      ).n,
    ).toBe(1);
  });

  it('action resolves all reports on the target once: −5 reputation, removes the post, suspends matching', async () => {
    const owner = await user();
    const i = await intent(owner, 'Suspicious item');
    const r1 = await user();
    const r2 = await user();
    await db.query(`select report_target($1, 'intent', $2, 'scam', null)`, [r1, i]);
    await db.query(`select report_target($1, 'intent', $2, 'spam', null)`, [r2, i]);
    const rep = (await one(`select id from reports where reporter_id = $1`, [r1])).id;
    const mod = await user({ role: 'moderator' });
    const r = await one(`select resolve_report($1, $2, 'action', true, 7) as r`, [mod, rep]);
    expect(r.r.resolved).toBe(2);
    const u = await one(
      `select reputation_score, matching_suspended_until > now() + interval '6 days' as susp from users where id = $1`,
      [owner],
    );
    expect(u).toEqual({ reputation_score: -5, susp: true });
    expect(await one(`select moderation_status, status from physical_intents where id = $1`, [i])).toEqual({
      moderation_status: 'rejected',
      status: 'withdrawn',
    });
  });

  it('dismissing a report that sent a post back to review makes it live again; article reports are refused', async () => {
    const owner = await user();
    const i = await intent(owner, 'Kids bicycle');
    const r1 = await user();
    await db.query(`select report_target($1, 'intent', $2, 'prohibited_item', null)`, [r1, i]);
    expect(
      (await one(`select moderation_status from physical_intents where id = $1`, [i])).moderation_status,
    ).toBe('needs_review');
    const rep = (await one(`select id from reports where reporter_id = $1`, [r1])).id;
    await db.query(`select resolve_report(null, $1, 'dismiss')`, [rep]);
    expect(
      (await one(`select moderation_status from physical_intents where id = $1`, [i])).moderation_status,
    ).toBe('approved');

    const art = (await one(`select id from articles_library limit 1`)).id;
    const r2 = await user();
    const aRep = (
      await one(
        `insert into reports (reporter_id, target_type, target_id, reason) values ($1, 'article', $2, 'other') returning id`,
        [r2, art],
      )
    ).id;
    expect(await err(db.query(`select resolve_report(null, $1, 'dismiss')`, [aRep]))).toBe('INVALID_TARGET');
  });
});

describe('admin_adjust_points', () => {
  it('credits and debits with an admin_adjust ledger row, never below zero, audited', async () => {
    const admin = await user({ role: 'super_admin' });
    const u = await user({ points: 10 });
    expect(Number((await one(`select admin_adjust_points($1, $2, 25, 'goodwill') as b`, [admin, u])).b)).toBe(
      35,
    );
    expect(Number((await one(`select admin_adjust_points($1, $2, -30, 'fix') as b`, [admin, u])).b)).toBe(5);
    expect(await err(db.query(`select admin_adjust_points($1, $2, -6, 'too much')`, [admin, u]))).toBe(
      'INSUFFICIENT_POINTS',
    );
    expect(await err(db.query(`select admin_adjust_points($1, $2, 0, 'zero')`, [admin, u]))).toBe(
      'INVALID_AMOUNT',
    );
    const led = await q(`select delta, reason from points_ledger where user_id = $1 order by id`, [u]);
    expect(led).toEqual([
      { delta: 25, reason: 'admin_adjust' },
      { delta: -30, reason: 'admin_adjust' },
    ]);
    expect(
      (
        await one(
          `select count(*)::int n from audit_log where action = 'user.points_adjust' and target_id = $1`,
          [u],
        )
      ).n,
    ).toBe(2);
  });
});

describe('admin lists and stats', () => {
  it('admin_list_users searches usernames literally (wildcards escaped) and never returns pi_uid', async () => {
    const u = await user();
    await db.query(`update users set pi_username = 'needle_user%x' where id = $1`, [u]);
    await user();
    const r = (await one(`select admin_list_users('needle_user%', null, null, null, 50, 0) as r`)).r;
    expect(r.total).toBe(1);
    expect(r.rows[0].pi_username).toBe('needle_user%x');
    expect(r.rows[0]).not.toHaveProperty('pi_uid');
    // '%' is matched literally: only the name that really contains it.
    expect((await one(`select admin_list_users('%', null, null, null, 50, 0) as r`)).r.total).toBe(1);
  });

  it('per-user AI usage totals match the call log; unknown_key rows are ignored; top list flags heavy users', async () => {
    const heavy = await user();
    const others = [await user(), await user(), await user(), await user(), await user(), await user()];
    const log = (u, purpose, tokens, cost, role = null) =>
      db.query(
        `insert into ai_call_log (user_id, purpose, ai_role, model, input_tokens, output_tokens, total_tokens, est_cost_usd, success)
         values ($1, $2, $3, 'm', $4, 10, $4 + 10, $5, true)`,
        [u, purpose, role, tokens, cost],
      );
    await log(heavy, 'chat', 990, 0.01, 'teacher');
    await log(heavy, 'chat', 990, 0.01, 'friend');
    await log(heavy, 'article', 9990, 0.1);
    await log(heavy, 'unknown_key', 0, 0);
    for (const o of others) await log(o, 'chat', 90, 0.001, 'friend');
    const usage = (
      await one(
        `select admin_user_ai_usage($1, now() - interval '1 day', now() + interval '1 minute') as r`,
        [heavy],
      )
    ).r;
    const sums = await one(
      `select count(*)::int calls, sum(total_tokens)::int tokens from ai_call_log where user_id = $1 and purpose <> 'unknown_key'`,
      [heavy],
    );
    expect(usage.totals.calls).toBe(sums.calls);
    expect(usage.totals.total_tokens).toBe(sums.tokens);
    expect(usage.by_role.map((r) => r.key).sort()).toEqual(['friend', 'teacher']);
    expect(usage.by_purpose.find((p) => p.key === 'unknown_key')).toBeUndefined();

    const top = (
      await one(`select admin_ai_top(now() - interval '1 day', now() + interval '1 minute', 10) as r`)
    ).r;
    expect(top.rows[0]).toMatchObject({ user_id: heavy, flagged: true });
    expect(top.rows.at(-1).flagged).toBe(false);
  });

  it('admin_overview and admin_coverage return the dashboard shapes', async () => {
    const o = (await one(`select admin_overview() as r`)).r;
    expect(o.users.total).toBeGreaterThan(0);
    expect(o.ai_daily).toHaveLength(30);
    expect(o.queues).toHaveProperty('open_reports');
    const cov = (await one(`select admin_coverage('en') as r`)).r;
    expect(cov.bands.length).toBeGreaterThan(0);
    expect(cov.categories[0].cells).toHaveLength(cov.bands.length);
  });
});

describe('copy_band_articles', () => {
  it('copies approved masters and re-linked translations to a new band, once', async () => {
    const [from] = await q(`select id from age_groups where key = '18-22'`);
    await db.query(`update age_groups set active = false where key = '23-27'`);
    const to = (
      await one(
        `insert into age_groups (key, min_age, max_age, labels, sort_order) values ('23-26', 23, 26, '{"en":"23-26"}', 99) returning id`,
      )
    ).id;
    const master = (
      await one(
        `insert into articles_library (topic_key, feed_type, age_group_id, country, language, title, summary, body_md, theory_name, discipline, source_refs, confidence, status)
         values ('procrastination', 'weakness', $1, 'GLOBAL', 'en', 'T', 'S', 'B', 'Th', 'psychology', '[]', 'high', 'approved') returning id`,
        [from.id],
      )
    ).id;
    await db.query(
      `insert into articles_library (topic_key, feed_type, age_group_id, country, language, title, summary, body_md, theory_name, discipline, source_refs, confidence, status, translated_from_id, machine_translated)
       values ('procrastination', 'weakness', $1, 'GLOBAL', 'si', 'T', 'S', 'B', 'Th', 'psychology', '[]', 'high', 'approved', $2, true)`,
      [from.id, master],
    );
    const n = (await one(`select copy_band_articles(null, $1, $2) as n`, [from.id, to])).n;
    expect(n).toBeGreaterThanOrEqual(2);
    const si = await one(
      `select t.translated_from_id = m.id as linked from articles_library t join articles_library m on m.age_group_id = $1 and m.language = 'en' and m.topic_key = 'procrastination'
        where t.age_group_id = $1 and t.language = 'si' and t.topic_key = 'procrastination'`,
      [to],
    );
    expect(si.linked).toBe(true);
    expect((await one(`select copy_band_articles(null, $1, $2) as n`, [from.id, to])).n).toBe(0);
  });
});

describe('account deletion & export', () => {
  it('export contains own data only; deletion wipes personal data, anonymises the user, keeps payments', async () => {
    const u = await user({ points: 30 });
    const other = await user();
    const sess = (await one(`insert into chat_sessions (user_id) values ($1) returning id`, [u])).id;
    await db.query(
      `insert into chat_messages (session_id, role, content) values ($1, 'user', 'my secret worry')`,
      [sess],
    );
    await db.query(
      `insert into user_growth_keys (user_id, topic_key, signal) values ($1, 'procrastination', 'weakness')`,
      [u],
    );
    await db.query(
      `insert into reminders (user_id, text, due_at) values ($1, 'Call mum', now() + interval '1 day')`,
      [u],
    );
    await db.query(
      `insert into pi_u2a_transactions (pi_payment_id, user_id, package_id, amount, points_to_credit, status) values ('pay-del', $1, 'pi1', 1, 100, 'completed')`,
      [u],
    );
    const rm = await room(other, u);
    await db.query(
      `insert into match_messages (room_id, sender_id, content) values ($1, $2, 'their msg'), ($1, $3, 'my msg')`,
      [rm, other, u],
    );

    const ex = (await one(`select export_user_data($1) as r`, [u])).r;
    expect(ex.chat.map((m) => m.content)).toEqual(['my secret worry']);
    expect(ex.reminders[0].text).toBe('Call mum');
    expect(ex.match_messages_sent.map((m) => m.content)).toEqual(['my msg']);
    expect(JSON.stringify(ex)).not.toContain('their msg');
    expect(ex.payments[0]).toMatchObject({ package_id: 'pi1', status: 'completed' });

    const res = (await one(`select delete_user_account($1) as r`, [u])).r;
    expect(res.photos).toEqual(['u/p.jpg']);
    for (const t of ['chat_sessions', 'user_growth_keys', 'reminders', 'notifications']) {
      expect((await one(`select count(*)::int n from ${t} where user_id = $1`, [u])).n).toBe(0);
    }
    expect((await one(`select count(*)::int n from match_messages where sender_id = $1`, [u])).n).toBe(0);
    expect((await one(`select count(*)::int n from match_messages where room_id = $1`, [rm])).n).toBe(1);
    const row = await one(
      `select pi_uid, pi_username, country, deleted_at is not null as deleted from users where id = $1`,
      [u],
    );
    expect(row.pi_uid).toBe(`deleted:${u}`);
    expect(row.pi_username).toMatch(/^deleted_/);
    expect(row.country).toBeNull();
    expect(row.deleted).toBe(true);
    expect((await one(`select count(*)::int n from pi_u2a_transactions where user_id = $1`, [u])).n).toBe(1);
    expect(
      await one(`select title, photo_path from physical_intents where user_id = $1 and kind = 'offer'`, [u]),
    ).toEqual({
      title: '[deleted]',
      photo_path: null,
    });
    expect((await one(`select status from match_rooms where id = $1`, [rm])).status).toBe('closed');
    expect(await err(db.query(`select delete_user_account($1)`, [u]))).toBe('USER_NOT_FOUND');
    expect((await one(`select export_user_data($1) as r`, [u])).r).toBeNull();
  });

  it('keeps a reported post and reported room messages for the review', async () => {
    const u = await user();
    const reporter = await user({ points: 50 });
    const i = await intent(u, 'Reported thing');
    await db.query(`select report_target($1, 'intent', $2, 'scam', null)`, [reporter, i]);
    await db.query(`select delete_user_account($1)`, [u]);
    expect(
      await one(`select title, deleted_at is not null as hidden from physical_intents where id = $1`, [i]),
    ).toEqual({
      title: 'Reported thing',
      hidden: true,
    });
  });
});

describe('purge_old_notifications', () => {
  it('removes old read and very old notifications only', async () => {
    const u = await user();
    await db.query(
      `insert into notifications (user_id, type, read_at, created_at) values
        ($1, 'x', now() - interval '40 days', now() - interval '41 days'),
        ($1, 'x', null, now() - interval '200 days'),
        ($1, 'x', null, now() - interval '40 days'),
        ($1, 'x', now(), now())`,
      [u],
    );
    expect((await one(`select purge_old_notifications() as n`)).n).toBe(2);
    expect((await one(`select count(*)::int n from notifications where user_id = $1`, [u])).n).toBe(2);
  });
});
