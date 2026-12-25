-- Token pricing (admin decision, Dec 2026). The wallet unit is now a TOKEN:
--   * $3 buys 1,000,000 tokens (tokens_usd_per_million). A top-up is turned into dollars with the OKX Pi
--     price at approve time; the token amount and the rate are frozen on the transaction.
--   * AI actions (chat, plan, where to find, voice, My Stars guide) cost the tokens the AI call really used:
--     spend() only checks a minimum balance, settle_spend() charges after the call.
--   * Other actions (goods search, match chat, ads) have fixed token prices.
--   * Every account gets free_chat_start (15) chat messages ONCE, not weekly.
-- Old balances and prices move over at 1 point = 1,000 tokens. Column names keep the word "points".
-- Run this BEFORE deploying the server version that calls settle_spend().

alter table users add column if not exists free_chats_used int not null default 0;
alter table pi_u2a_transactions add column if not exists pi_usd_rate numeric(18,8);
-- A token action waits for its real cost: hold = the minimum it was let in with, settled = charged.
alter table usage_events add column if not exists hold int not null default 0;
alter table usage_events add column if not exists settled boolean not null default true;

-- One-time change of unit (the 'wallet_unit' row stops it from running twice).
do $$ begin
  if exists (select 1 from app_settings where key = 'wallet_unit') then return; end if;

  update point_wallets set balance = balance * 1000, lifetime_topped_up = lifetime_topped_up * 1000,
                           lifetime_spent = lifetime_spent * 1000;
  update points_ledger set delta = delta * 1000, balance_after = balance_after * 1000;
  update usage_events set cost = cost * 1000;
  update pi_u2a_transactions set points_to_credit = points_to_credit * 1000;
  update ads set points_per_1000 = points_per_1000 * 1000, budget_points = budget_points * 1000,
                 points_spent = points_spent * 1000;
  update app_settings set value = to_jsonb((value #>> '{}')::bigint * 1000) where key = 'ad_points_per_1000';
  -- Fixed prices × 1,000; for AI actions the number is now the smallest balance needed to start.
  update app_settings
     set value = (select jsonb_object_agg(k, v::bigint * 1000) from jsonb_each_text(value) as e(k, v))
                 || '{"chat_message": 1000, "where_to_find": 500, "voice_transcription": 500, "stars_guide": 10000}'::jsonb
   where key = 'point_costs';
  update app_settings set value = value - 'chat_messages' where key = 'weekly_free';
  update app_settings set value = '5000' where key = 'low_balance_threshold_points';
  update app_settings set value = '[{"id":"pi1","pi_amount":1,"bonus_points":0},{"id":"pi2","pi_amount":2,"bonus_points":0},{"id":"pi5","pi_amount":5,"bonus_points":0},{"id":"pi10","pi_amount":10,"bonus_points":0}]'
   where key = 'topup_packages';
  delete from app_settings where key = 'points_per_pi';

  insert into app_settings (key, value) values ('wallet_unit', '"token"');
end $$;

insert into app_settings (key, value) values
  ('tokens_usd_per_million', '3'),
  ('free_chat_start', '15'),
  ('chat_reply_max_tokens', '250'),
  ('charge_prompt_tokens', 'true')
on conflict (key) do nothing;

-- Actions paid with the tokens the AI call used.
create or replace function is_token_action(p_action text) returns boolean language sql immutable as $$
  select p_action in ('chat_message', 'where_to_find', 'voice_transcription', 'stars_guide');
$$;
-- Actions that use the one-time free chat messages (instead of a weekly allowance).
create or replace function uses_free_chats(p_action text) returns boolean language sql immutable as $$
  select p_action in ('chat_message', 'where_to_find');
$$;

-- Atomic spend: free allowance first, then tokens. Idempotent per key, never negative.
-- Token actions are not charged here: cost 0 comes back and settle_spend() charges the real tokens.
-- Calls still waiting for settle_spend() count against the balance, so parallel calls can't share it.
create or replace function spend(p_user_id uuid, p_action text, p_ref_id text, p_idempotency_key text)
returns table (source text, cost int, balance bigint, free_left int)
language plpgsql as $$
declare
  m record;
  v_tz text;
  v_week date;
  v_limit int := 0;
  v_cost int;
  v_used int;
  v_balance bigint;
  v_held bigint;
  v_prev usage_events;
begin
  select * into m from spend_action_meta(p_action);
  select timezone into v_tz from users where id = p_user_id and deleted_at is null;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  v_week := user_week_start(v_tz);

  if uses_free_chats(p_action) then
    v_limit := setting_int('free_chat_start', 15);
  else
    select coalesce((value ->> m.free_key)::int, 0) into v_limit from app_settings where key = 'weekly_free';
    v_limit := coalesce(v_limit, 0);
  end if;
  select coalesce((value ->> m.cost_key)::int, 1) into v_cost from app_settings where key = 'point_costs';
  v_cost := coalesce(v_cost, 1);

  insert into point_wallets (user_id) values (p_user_id) on conflict do nothing;
  -- One spend at a time per user.
  select w.balance into v_balance from point_wallets w where w.user_id = p_user_id for update;

  -- A token action that failed and was given back may be tried again with the same key.
  delete from usage_events e where e.idempotency_key = p_idempotency_key and e.refunded and not e.settled;
  -- Idempotency: the same key never charges twice.
  select * into v_prev from usage_events where idempotency_key = p_idempotency_key;
  if found then
    if uses_free_chats(p_action) then
      select free_chats_used into v_used from users where id = p_user_id;
    else
      execute format('select %I from weekly_usage where user_id = $1 and week_start = $2', m.usage_col)
        into v_used using p_user_id, v_prev.week_start;
    end if;
    return query select v_prev.source, v_prev.cost, v_balance, greatest(0, v_limit - coalesce(v_used, 0));
    return;
  end if;

  -- 1) free allowance
  if uses_free_chats(p_action) then
    update users set free_chats_used = free_chats_used + 1
     where id = p_user_id and free_chats_used < v_limit returning free_chats_used into v_used;
  else
    insert into weekly_usage (user_id, week_start) values (p_user_id, v_week) on conflict do nothing;
    execute format(
      'update weekly_usage set %1$I = %1$I + 1 where user_id = $1 and week_start = $2 and %1$I < $3 returning %1$I',
      m.usage_col) into v_used using p_user_id, v_week, v_limit;
  end if;
  if v_used is not null then
    insert into usage_events (idempotency_key, user_id, action, source, week_start, cost)
    values (p_idempotency_key, p_user_id, p_action, 'free', v_week, 0);
    return query select 'free'::text, 0, v_balance, v_limit - v_used;
    return;
  end if;

  -- 2) tokens. Holds older than 5 minutes belong to calls that never finished.
  select coalesce(sum(e.hold), 0) into v_held from usage_events e
   where e.user_id = p_user_id and not e.settled and not e.refunded and e.created_at > now() - interval '5 minutes';
  if v_balance - v_held < v_cost then
    raise exception 'INSUFFICIENT_POINTS' using detail = json_build_object('needed', v_cost)::text;
  end if;

  if is_token_action(p_action) then
    insert into usage_events (idempotency_key, user_id, action, source, week_start, cost, hold, settled)
    values (p_idempotency_key, p_user_id, p_action, 'points', v_week, 0, v_cost, false);
    return query select 'points'::text, 0, v_balance, 0;
    return;
  end if;

  update point_wallets w set balance = w.balance - v_cost, lifetime_spent = w.lifetime_spent + v_cost
   where w.user_id = p_user_id returning w.balance into v_balance;
  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  values (p_user_id, -v_cost, p_action, p_action, p_ref_id, v_balance, p_idempotency_key);
  insert into usage_events (idempotency_key, user_id, action, source, week_start, cost)
  values (p_idempotency_key, p_user_id, p_action, 'points', v_week, v_cost);
  return query select 'points'::text, v_cost, v_balance, 0;
end $$;

-- Charge the tokens a finished AI call used. Once per key; at most what is left in the wallet.
-- Free, refunded, already charged and unknown keys charge nothing.
create or replace function settle_spend(p_idempotency_key text, p_tokens int)
returns table (cost int, balance bigint)
language plpgsql as $$
declare
  e usage_events;
  v_cost int := 0;
  v_balance bigint;
begin
  select * into e from usage_events where idempotency_key = p_idempotency_key;
  if not found then return; end if;
  select w.balance into v_balance from point_wallets w where w.user_id = e.user_id for update;

  update usage_events u set settled = true
   where u.idempotency_key = p_idempotency_key and not u.settled and not u.refunded returning u.* into e;
  if found then
    v_cost := least(greatest(coalesce(p_tokens, 0), 0), v_balance)::int;
    if v_cost > 0 then
      update point_wallets w set balance = w.balance - v_cost, lifetime_spent = w.lifetime_spent + v_cost
       where w.user_id = e.user_id returning w.balance into v_balance;
      insert into points_ledger (user_id, delta, reason, ref_type, balance_after, idempotency_key)
      values (e.user_id, -v_cost, e.action, e.action, v_balance, p_idempotency_key);
      update usage_events u set cost = v_cost where u.idempotency_key = p_idempotency_key;
    end if;
  end if;
  return query select v_cost, v_balance;
end $$;

-- Undo a spend after a failed AI call or a crisis message. Idempotent.
create or replace function refund_spend(p_idempotency_key text)
returns boolean
language plpgsql as $$
declare
  e usage_events;
  m record;
  v_balance bigint;
begin
  update usage_events set refunded = true
   where idempotency_key = p_idempotency_key and not refunded
   returning * into e;
  if not found then return false; end if;
  select * into m from spend_action_meta(e.action);

  if e.source = 'free' then
    if uses_free_chats(e.action) then
      update users set free_chats_used = greatest(0, free_chats_used - 1) where id = e.user_id;
    else
      execute format('update weekly_usage set %1$I = greatest(0, %1$I - 1) where user_id = $1 and week_start = $2',
        m.usage_col) using e.user_id, e.week_start;
    end if;
  elsif e.cost > 0 then
    update point_wallets set balance = balance + e.cost, lifetime_spent = greatest(0, lifetime_spent - e.cost)
     where user_id = e.user_id returning balance into v_balance;
    insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
    values (e.user_id, e.cost, 'reversal', 'usage_event', e.idempotency_key, v_balance, e.idempotency_key || ':rev')
    on conflict (idempotency_key) do nothing;
  end if;
  return true;
end $$;

-- Wallet dashboard: chat messages are now a one-time allowance ('free_chat'), the rest stays weekly.
create or replace function wallet_overview(p_user_id uuid)
returns jsonb
language plpgsql stable as $$
declare
  v_tz text;
  v_chats int;
  v_week date;
  w point_wallets;
  u weekly_usage;
  v_free jsonb;
  v_costs jsonb;
  v_paid_active int;
  v_paid_paused int;
  v_spent_4w bigint;
  v_avg numeric;
begin
  select timezone, free_chats_used into v_tz, v_chats from users where id = p_user_id and deleted_at is null;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  v_week := user_week_start(v_tz);
  select * into w from point_wallets where user_id = p_user_id;
  select * into u from weekly_usage where user_id = p_user_id and week_start = v_week;
  select value into v_free from app_settings where key = 'weekly_free';
  select value into v_costs from app_settings where key = 'point_costs';
  select count(*) filter (where status = 'active'), count(*) filter (where status = 'paused')
    into v_paid_active, v_paid_paused
    from user_categories where user_id = p_user_id and removed_at is null and slot_source = 'paid';
  select coalesce(-sum(delta), 0) into v_spent_4w from points_ledger
   where user_id = p_user_id and delta < 0 and reason <> 'reversal' and created_at > now() - interval '28 days';
  v_avg := greatest(v_spent_4w / 4.0, (v_paid_active + v_paid_paused) * extra_category_week_cost());

  return jsonb_build_object(
    'balance', coalesce(w.balance, 0),
    'lifetime_topped_up', coalesce(w.lifetime_topped_up, 0),
    'lifetime_spent', coalesce(w.lifetime_spent, 0),
    'last_topup_at', w.last_topup_at,
    'week_start', v_week,
    'next_week_start', v_week + 7,
    'free_chat', jsonb_build_object('limit', setting_int('free_chat_start', 15), 'used', v_chats),
    'usage', jsonb_build_object(
      'voice_transcriptions', coalesce(u.voice_transcriptions, 0),
      'match_chats', coalesce(u.match_chats, 0),
      'goods_searches', coalesce(u.goods_searches, 0)),
    'free', coalesce(v_free, '{}'::jsonb),
    'costs', coalesce(v_costs, '{}'::jsonb),
    'paid_categories', jsonb_build_object('active', v_paid_active, 'paused', v_paid_paused),
    'next_weekly_charge', (v_paid_active + v_paid_paused) * extra_category_week_cost(),
    'avg_weekly_spend', round(v_avg, 1),
    'weeks_left', case when v_avg > 0 then least(9999, floor(coalesce(w.balance, 0) / v_avg))::int else null end,
    'low_balance', coalesce(w.balance, 0) < setting_int('low_balance_threshold_points', 5000) and v_avg > 0
  );
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function is_token_action(text) from public, anon, authenticated;
    revoke execute on function uses_free_chats(text) from public, anon, authenticated;
    revoke execute on function spend(uuid, text, text, text) from public, anon, authenticated;
    revoke execute on function settle_spend(text, int) from public, anon, authenticated;
    revoke execute on function refund_spend(text) from public, anon, authenticated;
    revoke execute on function wallet_overview(uuid) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
