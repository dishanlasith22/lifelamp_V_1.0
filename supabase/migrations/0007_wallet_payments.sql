-- 0007: Points wallet & Pi U2A payments (Sections 6.9, 9, 10).
-- Paid extra categories, weekly billing, idempotent top-up crediting, wallet overview, reminders.
-- Idempotent (create or replace / drop if exists).

-- ---------------------------------------------------------------------------
-- charge_points: deduct points atomically, never negative, idempotent by ledger key.
-- Returns the balance after the charge (or after the earlier charge with the same key).
-- ---------------------------------------------------------------------------
create or replace function charge_points(p_user_id uuid, p_amount int, p_reason text, p_ref_type text,
                                         p_ref_id text, p_idempotency_key text)
returns bigint
language plpgsql as $$
declare
  v_balance bigint;
begin
  if p_amount <= 0 then
    insert into point_wallets (user_id) values (p_user_id) on conflict do nothing;
    return (select balance from point_wallets where user_id = p_user_id);
  end if;
  if exists (select 1 from points_ledger where idempotency_key = p_idempotency_key) then
    return (select balance from point_wallets where user_id = p_user_id);
  end if;
  insert into point_wallets (user_id) values (p_user_id) on conflict do nothing;
  update point_wallets w set balance = w.balance - p_amount, lifetime_spent = w.lifetime_spent + p_amount,
                             updated_at = now()
   where w.user_id = p_user_id and w.balance >= p_amount
   returning w.balance into v_balance;
  if v_balance is null then
    raise exception 'INSUFFICIENT_POINTS' using detail = json_build_object('needed', p_amount)::text;
  end if;
  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  values (p_user_id, -p_amount, p_reason, p_ref_type, p_ref_id, v_balance, p_idempotency_key);
  return v_balance;
end $$;

create or replace function extra_category_week_cost() returns int
language sql stable as $$
  select coalesce((select (value ->> 'extra_category_per_week')::int from app_settings where key = 'point_costs'), 20);
$$;

-- Idempotency key for "user U billed for category C in week W" — the add-time charge and the
-- weekly billing run share it, so a category is never charged twice for the same week.
-- (The ledger key is globally unique, so it MUST include the user.)
drop function if exists category_week_key(date, uuid);
create or replace function category_week_key(p_user_id uuid, p_week date, p_category_id uuid) returns text
language sql immutable as $$
  select 'week:' || p_week::text || ':user:' || p_user_id::text || ':cat:' || p_category_id::text
$$;

-- ---------------------------------------------------------------------------
-- add_user_category(user, category, allow_paid)
-- Same rules as before; when the free slots are full and allow_paid = true, the category becomes a
-- paid slot and the current week is charged immediately (402 INSUFFICIENT_POINTS otherwise,
-- nothing saved).
-- ---------------------------------------------------------------------------
drop function if exists add_user_category(uuid, uuid);
create or replace function add_user_category(p_user_id uuid, p_category_id uuid, p_allow_paid boolean default false)
returns user_categories
language plpgsql as $$
declare
  v_cat life_categories;
  v_used int;
  v_mode text;
  v_tz text;
  v_week date;
  v_row user_categories;
begin
  select timezone into v_tz from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_cat from life_categories where id = p_category_id and active and deleted_at is null;
  if not found then raise exception 'CATEGORY_NOT_FOUND'; end if;

  if exists (select 1 from user_categories
              where user_id = p_user_id and category_id = p_category_id and removed_at is null) then
    raise exception 'CATEGORY_ALREADY_ADDED';
  end if;

  if v_cat.is_free_always then
    insert into user_categories (user_id, category_id, slot_source)
    values (p_user_id, p_category_id, 'always_free') returning * into v_row;
    return v_row;
  end if;

  select m.mode into v_mode from user_category_modes(p_user_id) m where m.category_id = p_category_id;
  if v_mode = 'hidden' then raise exception 'CATEGORY_HIDDEN'; end if;

  if user_category_changes_30d(p_user_id) >= setting_int('category_change_limit_per_30d', 4) then
    raise exception 'CATEGORY_CHANGE_LIMIT';
  end if;

  select count(*) into v_used from user_categories
   where user_id = p_user_id and removed_at is null and slot_source = 'free';
  if v_used < setting_int('free_category_limit', 3) then
    insert into user_categories (user_id, category_id, slot_source)
    values (p_user_id, p_category_id, 'free') returning * into v_row;
    return v_row;
  end if;

  if not p_allow_paid then raise exception 'CATEGORY_LIMIT_REACHED'; end if;

  v_week := user_week_start(v_tz);
  perform charge_points(p_user_id, extra_category_week_cost(), 'extra_category_week', 'category',
                        p_category_id::text, category_week_key(p_user_id, v_week, p_category_id));
  insert into user_categories (user_id, category_id, slot_source)
  values (p_user_id, p_category_id, 'paid') returning * into v_row;
  return v_row;
end $$;

-- ---------------------------------------------------------------------------
-- remove_user_category: when a FREE slot is freed, the oldest paid category moves into it
-- (the user stops paying for it). DECISION: fairest for the user, and keeps billing simple.
-- ---------------------------------------------------------------------------
create or replace function remove_user_category(p_user_id uuid, p_category_id uuid)
returns void
language plpgsql as $$
declare v_row user_categories;
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_row from user_categories
   where user_id = p_user_id and category_id = p_category_id and removed_at is null;
  if not found then raise exception 'CATEGORY_NOT_ADDED'; end if;
  if v_row.slot_source = 'always_free' then raise exception 'CATEGORY_ALWAYS_ON'; end if;

  if user_category_changes_30d(p_user_id) >= setting_int('category_change_limit_per_30d', 4) then
    raise exception 'CATEGORY_CHANGE_LIMIT';
  end if;

  update user_categories set removed_at = now()
   where user_id = p_user_id and category_id = p_category_id and removed_at is null;

  if v_row.slot_source = 'free' then
    update user_categories set slot_source = 'free', status = 'active'
     where (user_id, category_id, added_at) in (
       select user_id, category_id, added_at from user_categories
        where user_id = p_user_id and removed_at is null and slot_source = 'paid'
        order by added_at limit 1);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- bill_week(user, week_start): charge every paid category for the week, oldest first. When points
-- run out, that category and all newer paid ones are paused (kept, not deleted). Runs once per
-- user per week (weekly_billing_runs primary key).
-- ---------------------------------------------------------------------------
create or replace function bill_week(p_user_id uuid, p_week date)
returns jsonb
language plpgsql as $$
declare
  c record;
  v_cost int := extra_category_week_cost();
  v_charged int := 0;
  v_paused int := 0;
  v_out boolean := false;
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then return jsonb_build_object('skipped', true); end if;

  insert into weekly_billing_runs (user_id, week_start, points_charged)
  values (p_user_id, p_week, 0) on conflict do nothing;
  if not found then return jsonb_build_object('already_billed', true); end if;

  for c in
    select category_id, status from user_categories
     where user_id = p_user_id and removed_at is null and slot_source = 'paid'
     order by added_at
  loop
    if not v_out then
      begin
        if not exists (select 1 from points_ledger where idempotency_key = category_week_key(p_user_id, p_week, c.category_id)) then
          perform charge_points(p_user_id, v_cost, 'extra_category_week', 'category', c.category_id::text,
                                category_week_key(p_user_id, p_week, c.category_id));
          v_charged := v_charged + v_cost;
        end if;
        if c.status = 'paused' then
          update user_categories set status = 'active'
           where user_id = p_user_id and category_id = c.category_id and removed_at is null;
        end if;
      exception when raise_exception then
        if sqlerrm <> 'INSUFFICIENT_POINTS' then raise; end if;
        v_out := true;
      end;
    end if;
    if v_out then
      if c.status <> 'paused' then v_paused := v_paused + 1; end if;
      update user_categories set status = 'paused'
       where user_id = p_user_id and category_id = c.category_id and removed_at is null;
    end if;
  end loop;

  update weekly_billing_runs set points_charged = v_charged, categories_paused = v_paused
   where user_id = p_user_id and week_start = p_week;
  if v_paused > 0 then
    insert into notifications (user_id, type, payload)
    values (p_user_id, 'category_paused', jsonb_build_object('count', v_paused, 'cost', v_cost));
  end if;
  return jsonb_build_object('charged', v_charged, 'paused', v_paused);
end $$;

-- Hourly job: bill every user with paid categories whose local week started and isn't billed yet.
create or replace function bill_due_weeks()
returns int
language plpgsql as $$
declare
  u record;
  n int := 0;
begin
  for u in
    select distinct us.id, user_week_start(us.timezone) as wk
      from users us
      join user_categories uc on uc.user_id = us.id and uc.removed_at is null and uc.slot_source = 'paid'
     where us.deleted_at is null
       and not exists (select 1 from weekly_billing_runs r where r.user_id = us.id and r.week_start = user_week_start(us.timezone))
  loop
    perform bill_week(u.id, u.wk);
    n := n + 1;
  end loop;
  return n;
end $$;

-- After a top-up: resume paused categories (oldest first) while points last, charging this week.
create or replace function resume_paused_categories(p_user_id uuid)
returns int
language plpgsql as $$
declare
  c record;
  v_tz text;
  v_week date;
  n int := 0;
begin
  select timezone into v_tz from users where id = p_user_id;
  v_week := user_week_start(v_tz);
  for c in
    select category_id from user_categories
     where user_id = p_user_id and removed_at is null and slot_source = 'paid' and status = 'paused'
     order by added_at
  loop
    begin
      perform charge_points(p_user_id, extra_category_week_cost(), 'extra_category_week', 'category',
                            c.category_id::text, category_week_key(p_user_id, v_week, c.category_id));
      update user_categories set status = 'active'
       where user_id = p_user_id and category_id = c.category_id and removed_at is null;
      n := n + 1;
    exception when raise_exception then
      if sqlerrm <> 'INSUFFICIENT_POINTS' then raise; end if;
      exit;
    end;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- complete_pi_payment: mark a verified Pi payment completed and credit its points EXACTLY ONCE
-- (credited false → true in the same transaction as the wallet + ledger rows). The amount credited
-- is points_to_credit, fixed by the server at approve time.
-- ---------------------------------------------------------------------------
create or replace function complete_pi_payment(p_payment_id text, p_txid text, p_raw jsonb)
returns jsonb
language plpgsql as $$
declare
  t pi_u2a_transactions;
  v_balance bigint;
  v_resumed int := 0;
begin
  update pi_u2a_transactions
     set status = 'completed', txid = p_txid, credited = true, raw_payment = coalesce(p_raw, raw_payment), updated_at = now()
   where pi_payment_id = p_payment_id and credited = false and status in ('created', 'approved')
   returning * into t;

  if not found then
    select * into t from pi_u2a_transactions where pi_payment_id = p_payment_id;
    if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
    return jsonb_build_object('credited', false, 'status', t.status, 'points', t.points_to_credit,
                              'balance', (select balance from point_wallets where user_id = t.user_id));
  end if;

  insert into point_wallets (user_id) values (t.user_id) on conflict do nothing;
  update point_wallets
     set balance = balance + t.points_to_credit,
         lifetime_topped_up = lifetime_topped_up + t.points_to_credit,
         last_topup_at = now(), updated_at = now()
   where user_id = t.user_id
   returning balance into v_balance;
  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  values (t.user_id, t.points_to_credit, 'topup', 'pi_payment', p_payment_id, v_balance, 'topup:' || p_payment_id);
  insert into audit_log (actor_id, action, target_type, target_id, metadata)
  values (t.user_id, 'payment.complete', 'pi_payment', p_payment_id,
          jsonb_build_object('amount', t.amount, 'points', t.points_to_credit, 'txid', p_txid));

  v_resumed := resume_paused_categories(t.user_id);
  return jsonb_build_object('credited', true, 'status', 'completed', 'points', t.points_to_credit,
                            'balance', (select balance from point_wallets where user_id = t.user_id),
                            'resumed_categories', v_resumed);
end $$;

-- ---------------------------------------------------------------------------
-- wallet_overview: everything the Wallet dashboard needs, in one call.
-- weeks_left = balance / average weekly points spent over the last 4 weeks (null if no spending).
-- ---------------------------------------------------------------------------
create or replace function wallet_overview(p_user_id uuid)
returns jsonb
language plpgsql stable as $$
declare
  v_tz text;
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
  select timezone into v_tz from users where id = p_user_id and deleted_at is null;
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
  -- Upcoming paid categories are a known weekly cost even before any spending history exists.
  v_avg := greatest(v_spent_4w / 4.0, (v_paid_active + v_paid_paused) * extra_category_week_cost());

  return jsonb_build_object(
    'balance', coalesce(w.balance, 0),
    'lifetime_topped_up', coalesce(w.lifetime_topped_up, 0),
    'lifetime_spent', coalesce(w.lifetime_spent, 0),
    'last_topup_at', w.last_topup_at,
    'week_start', v_week,
    'next_week_start', v_week + 7,
    'usage', jsonb_build_object(
      'chat_messages', coalesce(u.chat_messages, 0),
      'voice_transcriptions', coalesce(u.voice_transcriptions, 0),
      'match_chats', coalesce(u.match_chats, 0),
      'goods_searches', coalesce(u.goods_searches, 0)),
    'free', coalesce(v_free, '{}'::jsonb),
    'costs', coalesce(v_costs, '{}'::jsonb),
    'paid_categories', jsonb_build_object('active', v_paid_active, 'paused', v_paid_paused),
    'next_weekly_charge', (v_paid_active + v_paid_paused) * extra_category_week_cost(),
    'avg_weekly_spend', round(v_avg, 1),
    'weeks_left', case when v_avg > 0 then floor(coalesce(w.balance, 0) / v_avg)::int else null end,
    'low_balance', coalesce(w.balance, 0) < setting_int('low_balance_threshold_points', 30) and v_avg > 0
  );
end $$;

-- ---------------------------------------------------------------------------
-- Wallet reminders (bell notifications, no push): low balance (at most once a week, only for users
-- who actually spend points) and the monthly top-up rhythm (30 days after the last top-up,
-- at most once every 30 days).
-- ---------------------------------------------------------------------------
create or replace function notify_wallet_reminders()
returns int
language plpgsql as $$
declare
  n int := 0;
  k int;
  v_threshold int := setting_int('low_balance_threshold_points', 30);
begin
  insert into notifications (user_id, type, payload)
  select w.user_id, 'low_balance', jsonb_build_object('balance', w.balance)
    from point_wallets w join users us on us.id = w.user_id and us.deleted_at is null
   where w.balance < v_threshold
     and exists (select 1 from points_ledger l where l.user_id = w.user_id and l.delta < 0
                  and l.reason <> 'reversal' and l.created_at > now() - interval '14 days')
     and not exists (select 1 from notifications x where x.user_id = w.user_id and x.type = 'low_balance'
                      and x.created_at > now() - interval '7 days');
  get diagnostics k = row_count;
  n := n + k;

  insert into notifications (user_id, type, payload)
  select w.user_id, 'monthly_topup', jsonb_build_object('balance', w.balance)
    from point_wallets w join users us on us.id = w.user_id and us.deleted_at is null
   where w.last_topup_at is not null and w.last_topup_at < now() - interval '30 days'
     and not exists (select 1 from notifications x where x.user_id = w.user_id and x.type = 'monthly_topup'
                      and x.created_at > now() - interval '30 days');
  get diagnostics k = row_count;
  return n + k;
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function charge_points(uuid, int, text, text, text, text) from public, anon, authenticated;
    revoke execute on function add_user_category(uuid, uuid, boolean) from public, anon, authenticated;
    revoke execute on function remove_user_category(uuid, uuid) from public, anon, authenticated;
    revoke execute on function bill_week(uuid, date) from public, anon, authenticated;
    revoke execute on function bill_due_weeks() from public, anon, authenticated;
    revoke execute on function resume_paused_categories(uuid) from public, anon, authenticated;
    revoke execute on function complete_pi_payment(text, text, jsonb) from public, anon, authenticated;
    revoke execute on function wallet_overview(uuid) from public, anon, authenticated;
    revoke execute on function notify_wallet_reminders() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
