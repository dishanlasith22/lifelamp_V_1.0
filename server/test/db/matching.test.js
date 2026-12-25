import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/pgliteDb.js';

let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];

async function user({ country = 'LK', region = 'LK-11', points = 0, status = 'active' } = {}) {
  const u = (
    await one(
      `insert into users (pi_uid, pi_username, country, region, status, timezone)
     values (gen_random_uuid()::text, 'm_' || substr(md5(random()::text),1,10), $1, $2, $3, 'UTC') returning id`,
      [country, region, status],
    )
  ).id;
  await db.query(`insert into point_wallets (user_id, balance) values ($1, $2)`, [u, points]);
  return u;
}
async function intent(u, kind, title, { category = 'books', type = 'item', status = 'approved' } = {}) {
  const r = await one(`select (insert_intent($1, $2, $3, $4, $5, null, null, $6, '{}', false)).id as id`, [
    u,
    kind,
    type,
    category,
    title,
    status,
  ]);
  return r.id;
}
const matches = async (u, i) => q(`select * from find_matches($1, $2, 20)`, [u, i]);
const err = (p) =>
  p.then(
    () => null,
    (e) => e.message,
  );

beforeAll(async () => {
  db = await createTestDb();
  await db.query(`update app_settings set value = '100' where key = 'intents_per_day'`);
}, 120_000);

describe('Pi networks (0038)', () => {
  it('a Testnet account and a Mainnet account never match, and cannot request each other', async () => {
    const real = await user({ country: 'JP', region: null, points: 100000 });
    const tester = await user({ country: 'JP', region: null, points: 100000 });
    await db.query(`update users set network = 'testnet' where id = $1`, [tester]);
    const need = await intent(real, 'need', 'School books');
    const offer = await intent(tester, 'offer', 'School books');
    expect(await matches(real, need)).toHaveLength(0);
    expect(await matches(tester, offer)).toHaveLength(0);
    await expect(db.query(`select create_match_request($1, $2, $3)`, [real, need, offer])).rejects.toThrow(
      /NOT_A_MATCH/,
    );
  });
});

describe('find_matches', () => {
  it('same country only, opposite kind, excludes own, blocked, age_review and suspended users; same region first', async () => {
    const me = await user({ region: 'LK-11' });
    const need = await intent(me, 'need', 'School books for grade 10');
    const near = await user({ region: 'LK-11' });
    const far = await user({ region: 'LK-21' });
    const abroad = await user({ country: 'IN', region: null });
    const minor = await user({ status: 'age_review' });
    const blocked = await user();
    const suspended = await user();
    const nearOffer = await intent(near, 'offer', 'Grade 10 books');
    const farOffer = await intent(far, 'offer', 'Old school books');
    await intent(abroad, 'offer', 'School books');
    await db.query(`update users set status = 'active' where id = $1`, [minor]);
    await intent(minor, 'offer', 'School books');
    await db.query(`update users set status = 'age_review' where id = $1`, [minor]);
    await intent(blocked, 'offer', 'School books');
    await db.query(`select block_user($1, $2)`, [blocked, me]); // blocked BY the other side
    await intent(suspended, 'offer', 'School books');
    await db.query(`update users set matching_suspended_until = now() + interval '1 day' where id = $1`, [
      suspended,
    ]);
    await intent(me, 'offer', 'My own spare books');
    await intent(near, 'need', 'Need books too'); // same kind as mine → no
    await intent(near, 'offer', 'Fix bicycles', { category: 'help_repair', type: 'help' }); // other type → no

    const rows = await matches(me, need);
    expect(rows.map((r) => r.intent_id)).toEqual([nearOffer, farOffer]);
    expect(rows[0]).toMatchObject({ same_region: true, request_status: null });
    expect(rows[0].pi_username).toMatch(/^m_/);
  });

  it('refuses intents that are not yours or not approved', async () => {
    const me = await user();
    const other = await user();
    const theirs = await intent(other, 'need', 'Chair');
    expect(await err(matches(me, theirs))).toMatch(/INTENT_NOT_FOUND/);
    const pending = await intent(me, 'need', 'Table', { status: 'needs_review' });
    expect(await err(matches(me, pending))).toMatch(/INTENT_NOT_ACTIVE/);
  });
});

describe('posting guard', () => {
  it('limits posts per 24h and blocks age_review / low reputation users', async () => {
    await db.query(`update app_settings set value = '3' where key = 'intents_per_day'`);
    const u = await user();
    for (let i = 0; i < 3; i++) await intent(u, 'need', `Item ${i}`);
    expect(await err(intent(u, 'need', 'Item 4'))).toMatch(/INTENT_DAILY_LIMIT/);
    const kid = await user({ status: 'age_review' });
    expect(await err(intent(kid, 'need', 'x'))).toMatch(/ACCOUNT_UNDER_REVIEW/);
    const low = await user();
    await db.query(`update users set reputation_score = -6 where id = $1`, [low]);
    expect(await err(intent(low, 'need', 'x'))).toMatch(/REPUTATION_TOO_LOW/);
    await db.query(`update app_settings set value = '100' where key = 'intents_per_day'`);
  });

  it('3 prohibited rejections in 7 days suspend matching for 7 days', async () => {
    const u = await user();
    for (let i = 0; i < 3; i++) {
      await one(
        `select insert_intent($1, 'offer', 'item', 'other', 'bad', null, null, 'rejected', '{prohibited}', true)`,
        [u],
      );
    }
    const s = await one(
      `select matching_suspended_until > now() + interval '6 days' as s from users where id = $1`,
      [u],
    );
    expect(s.s).toBe(true);
    expect(await err(intent(u, 'need', 'ok'))).toMatch(/MATCHING_SUSPENDED/);
  });
});

describe('match requests & rooms', () => {
  it('requester pays once when the room opens (free allowance first); decline charges nothing', async () => {
    const a = await user({ points: 25000 });
    const b = await user();
    const need = await intent(a, 'need', 'Bicycle');
    const offer = await intent(b, 'offer', 'Bicycle for kids');
    const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need, offer])).id;
    expect(await err(q(`select create_match_request($1, $2, $3)`, [a, need, offer]))).toMatch(
      /ALREADY_REQUESTED/,
    );
    expect(
      (
        await one(`select count(*)::int n from notifications where user_id = $1 and type = 'match_request'`, [
          b,
        ])
      ).n,
    ).toBe(1);
    expect(await err(q(`select accept_match_request($1, $2)`, [a, req]))).toMatch(/REQUEST_NOT_FOUND/); // only responder
    const r1 = (await one(`select accept_match_request($1, $2) r`, [b, req])).r;
    const r2 = (await one(`select accept_match_request($1, $2) r`, [b, req])).r;
    expect(r1.status).toBe('accepted');
    expect(r2.room_id).toBe(r1.room_id);
    const usage = await one(`select match_chats from weekly_usage where user_id = $1`, [a]);
    expect(usage.match_chats).toBe(1); // first room of the week is free
    expect((await one(`select balance from point_wallets where user_id = $1`, [a])).balance).toBe(25000);

    // Second room this week costs 10,000 tokens.
    const need2 = await intent(a, 'need', 'Bicycle pump');
    const c = await user();
    const offer2 = await intent(c, 'offer', 'Bicycle pump');
    const req2 = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need2, offer2])).id;
    await db.query(`select accept_match_request($1, $2)`, [c, req2]);
    expect((await one(`select balance from point_wallets where user_id = $1`, [a])).balance).toBe(15000);

    // Declined → nothing charged.
    const need3 = await intent(a, 'need', 'Bicycle lock');
    const d = await user();
    const offer3 = await intent(d, 'offer', 'Bicycle lock');
    const req3 = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need3, offer3])).id;
    await db.query(`select respond_match_request($1, $2, 'decline')`, [d, req3]);
    expect((await one(`select balance from point_wallets where user_id = $1`, [a])).balance).toBe(15000);
  });

  it('cannot request without free allowance or points; accept reports requester_cannot_pay without opening a room', async () => {
    const a = await user({ points: 0 });
    await db.query(
      `insert into weekly_usage (user_id, week_start, match_chats) values ($1, user_week_start('UTC'), 1)`,
      [a],
    );
    const b = await user();
    const need = await intent(a, 'need', 'Desk');
    const offer = await intent(b, 'offer', 'Desk');
    expect(await err(q(`select create_match_request($1, $2, $3)`, [a, need, offer]))).toMatch(
      /INSUFFICIENT_POINTS/,
    );
    await db.query(`update point_wallets set balance = 10000 where user_id = $1`, [a]);
    const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need, offer])).id;
    await db.query(`update point_wallets set balance = 0 where user_id = $1`, [a]);
    const r = (await one(`select accept_match_request($1, $2) r`, [b, req])).r;
    expect(r.status).toBe('requester_cannot_pay');
    expect((await one(`select count(*)::int n from match_rooms where match_request_id = $1`, [req])).n).toBe(
      0,
    );
  });

  it('complete → feedback updates reputation once; close returns posts to matching', async () => {
    const a = await user({ points: 50000 });
    const b = await user();
    const need = await intent(a, 'need', 'Lamp');
    const offer = await intent(b, 'offer', 'Lamp');
    const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need, offer])).id;
    const room = (await one(`select accept_match_request($1, $2) r`, [b, req])).r.room_id;
    expect(await err(q(`select leave_match_feedback($1, $2, 1::smallint, 'friendly')`, [a, room]))).toMatch(
      /ROOM_NOT_COMPLETED/,
    );
    await db.query(`select finish_match_room($1, $2, 'complete')`, [a, room]);
    await db.query(`select leave_match_feedback($1, $2, 1::smallint, 'friendly')`, [a, room]);
    await db.query(`select leave_match_feedback($1, $2, -1::smallint, 'no_show')`, [b, room]);
    expect(await err(q(`select leave_match_feedback($1, $2, 1::smallint, null)`, [a, room]))).toMatch(
      /FEEDBACK_ALREADY_GIVEN/,
    );
    expect((await one(`select reputation_score from users where id = $1`, [b])).reputation_score).toBe(1);
    expect((await one(`select reputation_score from users where id = $1`, [a])).reputation_score).toBe(-2);
    expect((await one(`select status from physical_intents where id = $1`, [need])).status).toBe('completed');

    const need2 = await intent(a, 'need', 'Mirror');
    const offer2 = await intent(b, 'offer', 'Mirror');
    const req2 = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need2, offer2])).id;
    const room2 = (await one(`select accept_match_request($1, $2) r`, [b, req2])).r.room_id;
    await db.query(`select finish_match_room($1, $2, 'close')`, [b, room2]);
    expect((await one(`select status from physical_intents where id = $1`, [offer2])).status).toBe('open');
  });
});

describe('reports', () => {
  it('reporting a message freezes the room; 3 distinct reporters suspend matching; possible_minor → age_review', async () => {
    const bad = await user();
    const reporters = [
      await user({ points: 50000 }),
      await user({ points: 50000 }),
      await user({ points: 50000 }),
    ];
    let firstRoom;
    for (const [i, r] of reporters.entries()) {
      const need = await intent(r, 'need', `Thing ${i}`);
      const offer = await intent(bad, 'offer', `Thing ${i}`);
      const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [r, need, offer])).id;
      const room = (await one(`select accept_match_request($1, $2) r`, [bad, req])).r.room_id;
      firstRoom ??= room;
      const msg = (
        await one(
          `insert into match_messages (room_id, sender_id, content) values ($1, $2, 'send Pi first') returning id`,
          [room, bad],
        )
      ).id;
      const res = (
        await one(`select report_target($1, 'match_message', $2, 'scam', null) r`, [r, String(msg)])
      ).r;
      expect(res).toMatchObject({ status: 'reported', room_frozen: true });
    }
    expect((await one(`select status from match_rooms where id = $1`, [firstRoom])).status).toBe('frozen');
    expect(
      (await one(`select matching_suspended_until > now() as s from users where id = $1`, [bad])).s,
    ).toBe(true);

    const kid = await user();
    await db.query(`select report_target($1, 'user', $2, 'possible_minor', null)`, [reporters[0], kid]);
    expect((await one(`select status from users where id = $1`, [kid])).status).toBe('age_review');
    expect(await err(q(`select report_target($1, 'user', $2, 'spam', null)`, [kid, kid]))).toMatch(
      /CANNOT_REPORT_SELF/,
    );
  });

  it('a prohibited_item report hides the intent for review', async () => {
    const owner = await user();
    const r = await user();
    const i = await intent(owner, 'offer', 'Strange item');
    await db.query(`select report_target($1, 'intent', $2, 'prohibited_item', null)`, [r, i]);
    expect(
      (await one(`select moderation_status from physical_intents where id = $1`, [i])).moderation_status,
    ).toBe('needs_review');
  });
});

describe('jobs', () => {
  it('expires old intents and purges old finished rooms unless a report is open', async () => {
    const a = await user({ points: 50000 });
    const b = await user();
    const old = await intent(a, 'need', 'Old');
    await db.query(`update physical_intents set expires_at = now() - interval '1 day' where id = $1`, [old]);
    expect((await one(`select expire_intents() n`)).n).toBeGreaterThanOrEqual(1);
    expect((await one(`select status from physical_intents where id = $1`, [old])).status).toBe('expired');

    const mk = async (t) => {
      const need = await intent(a, 'need', t);
      const offer = await intent(b, 'offer', t);
      const req = (await one(`select (create_match_request($1, $2, $3)).id as id`, [a, need, offer])).id;
      const room = (await one(`select accept_match_request($1, $2) r`, [b, req])).r.room_id;
      const m = (
        await one(
          `insert into match_messages (room_id, sender_id, content) values ($1, $2, 'hi') returning id`,
          [room, a],
        )
      ).id;
      await db.query(`select finish_match_room($1, $2, 'close')`, [a, room]);
      await db.query(`update match_rooms set closed_at = now() - interval '100 days' where id = $1`, [room]);
      return { room, m };
    };
    const plain = await mk('Purge me');
    const reported = await mk('Keep me');
    await db.query(
      `insert into reports (reporter_id, target_type, target_id, reason, subject_user_id) values ($1, 'match_message', $2, 'harassment', $1)`,
      [b, String(reported.m)],
    );
    await db.query(`select purge_match_messages()`);
    const left = async (room) =>
      (await one(`select count(*)::int n from match_messages where room_id = $1`, [room])).n;
    expect(await left(plain.room)).toBe(0);
    expect(await left(reported.room)).toBe(1);
  });
});
