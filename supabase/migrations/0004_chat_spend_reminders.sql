-- LifeLamp 0004: atomic spending (Section 6.9 / 10), growth keys, reminders delivery (M2).

-- One row per spend attempt that succeeded. Makes spend() idempotent and tells refund_spend()
-- whether the action used the free allowance or points. No user content stored.
create table if not exists usage_events (
  idempotency_key text primary key,
  user_id uuid not null references users(id) on delete cascade,
  action text not null,
  source text not null check (source in ('free','points')),
  week_start date not null,
  cost int not null default 0,
  refunded boolean not null default false,
  created_at timestamptz default now()
);
create index if not exists usage_events_user_idx on usage_events (user_id, created_at desc);
alter table usage_events enable row level security;

-- Reminders: when the in-app notification was created for the current due time.
alter table reminders add column if not exists notified_at timestamptz;
create index if not exists reminders_due_idx on reminders (due_at) where status = 'active' and notified_at is null;

-- Monday of the current week in the user's timezone (weekly allowances reset Mon 00:00 local).
create or replace function user_week_start(p_tz text, p_at timestamptz default now())
returns date language sql stable as $$
  select date_trunc('week', p_at at time zone coalesce(nullif(p_tz, ''), 'UTC'))::date;
$$;

-- action → (weekly_usage column, weekly_free key, point_costs key)
create or replace function spend_action_meta(p_action text, out usage_col text, out free_key text, out cost_key text)
language plpgsql immutable as $$
begin
  case p_action
    when 'chat_message' then usage_col := 'chat_messages'; free_key := 'chat_messages'; cost_key := 'chat_message';
    when 'where_to_find' then usage_col := 'chat_messages'; free_key := 'chat_messages'; cost_key := 'where_to_find';
    when 'voice_transcription' then usage_col := 'voice_transcriptions'; free_key := 'voice_transcriptions'; cost_key := 'voice_transcription';
    when 'goods_search' then usage_col := 'goods_searches'; free_key := 'goods_searches'; cost_key := 'goods_search';
    when 'match_chat_open' then usage_col := 'match_chats'; free_key := 'match_chats'; cost_key := 'match_chat_open';
    else raise exception 'UNKNOWN_ACTION';
  end case;
end $$;

-- Atomic spend: weekly free allowance first, then points; never negative; idempotent per key.
-- Raises INSUFFICIENT_POINTS (nothing is recorded in that case).
create or replace function spend(p_user_id uuid, p_action text, p_ref_id text, p_idempotency_key text)
returns table (source text, cost int, balance bigint, free_left int)
language plpgsql as $$
declare
  m record;
  v_tz text;
  v_week date;
  v_free_limit int;
  v_cost int;
  v_used int;
  v_balance bigint;
  v_prev usage_events;
begin
  select * into m from spend_action_meta(p_action);

  select timezone into v_tz from users where id = p_user_id and deleted_at is null;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  v_week := user_week_start(v_tz);

  select coalesce((value ->> m.free_key)::int, 0) into v_free_limit from app_settings where key = 'weekly_free';
  v_free_limit := coalesce(v_free_limit, 0);
  select coalesce((value ->> m.cost_key)::int, 1) into v_cost from app_settings where key = 'point_costs';
  v_cost := coalesce(v_cost, 1);

  insert into point_wallets (user_id) values (p_user_id) on conflict do nothing;

  -- Idempotency: the same key never charges twice.
  select * into v_prev from usage_events where idempotency_key = p_idempotency_key;
  if found then
    execute format('select %I from weekly_usage where user_id = $1 and week_start = $2', m.usage_col)
      into v_used using p_user_id, v_prev.week_start;
    return query select v_prev.source, v_prev.cost,
      (select w.balance from point_wallets w where w.user_id = p_user_id),
      greatest(0, v_free_limit - coalesce(v_used, 0));
    return;
  end if;

  -- 1) free allowance (atomic conditional increment)
  insert into weekly_usage (user_id, week_start) values (p_user_id, v_week) on conflict do nothing;
  execute format(
    'update weekly_usage set %1$I = %1$I + 1 where user_id = $1 and week_start = $2 and %1$I < $3 returning %1$I',
    m.usage_col) into v_used using p_user_id, v_week, v_free_limit;

  if v_used is not null then
    insert into usage_events (idempotency_key, user_id, action, source, week_start, cost)
    values (p_idempotency_key, p_user_id, p_action, 'free', v_week, 0);
    return query select 'free'::text, 0,
      (select w.balance from point_wallets w where w.user_id = p_user_id), v_free_limit - v_used;
    return;
  end if;

  -- 2) points (conditional decrement: can never go negative)
  update point_wallets w set balance = w.balance - v_cost, lifetime_spent = w.lifetime_spent + v_cost
   where w.user_id = p_user_id and w.balance >= v_cost
   returning w.balance into v_balance;
  if v_balance is null then
    raise exception 'INSUFFICIENT_POINTS' using detail = json_build_object('needed', v_cost)::text;
  end if;

  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  values (p_user_id, -v_cost, case when p_action = 'where_to_find' then 'where_to_find' else p_action end,
          p_action, p_ref_id, v_balance, p_idempotency_key);
  insert into usage_events (idempotency_key, user_id, action, source, week_start, cost)
  values (p_idempotency_key, p_user_id, p_action, 'points', v_week, v_cost);
  return query select 'points'::text, v_cost, v_balance, 0;
end $$;

-- Undo a spend after a failed AI call or a crisis message (Section 6.9 "Refund on failure"). Idempotent.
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
    execute format('update weekly_usage set %1$I = greatest(0, %1$I - 1) where user_id = $1 and week_start = $2',
      m.usage_col) using e.user_id, e.week_start;
  else
    update point_wallets set balance = balance + e.cost, lifetime_spent = greatest(0, lifetime_spent - e.cost)
     where user_id = e.user_id returning balance into v_balance;
    insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
    values (e.user_id, e.cost, 'reversal', 'usage_event', e.idempotency_key, v_balance, e.idempotency_key || ':rev')
    on conflict (idempotency_key) do nothing;
  end if;
  return true;
end $$;

-- Save / strengthen a growth key. Muted keys are never updated (user said "don't track this").
-- Returns true when the key was saved.
create or replace function record_growth_key(p_user_id uuid, p_topic_key text, p_signal text)
returns boolean
language plpgsql as $$
declare v_muted boolean;
begin
  select muted into v_muted from user_growth_keys where user_id = p_user_id and topic_key = p_topic_key;
  if coalesce(v_muted, false) then return false; end if;

  insert into user_growth_keys (user_id, topic_key, signal)
  values (p_user_id, p_topic_key, p_signal)
  on conflict (user_id, topic_key) do update
    set strength = case when user_growth_keys.deleted_at is null then user_growth_keys.strength + 1 else 1 end,
        signal = excluded.signal,
        last_detected_at = now(),
        deleted_at = null
  where not user_growth_keys.muted;
  return true;
end $$;

-- Create bell notifications for due reminders; repeating reminders move to their next date.
-- Called every minute by jobs/dueReminders.js. Returns how many fired.
create or replace function fire_due_reminders()
returns int
language plpgsql as $$
declare
  r record;
  n int := 0;
  v_tz text;
  v_step interval;
  v_next timestamp;
begin
  for r in
    select * from reminders
     where status in ('active','snoozed') and notified_at is null and due_at <= now()
     order by due_at
     limit 500
     for update skip locked
  loop
    insert into notifications (user_id, type, payload)
    values (r.user_id, 'reminder_due', jsonb_build_object('reminder_id', r.id, 'text', r.text, 'due_at', r.due_at));
    n := n + 1;

    if r.repeat is null then
      update reminders set notified_at = now(), status = 'active' where id = r.id;
    else
      select coalesce(timezone, 'UTC') into v_tz from users where id = r.user_id;
      v_step := case r.repeat when 'daily' then interval '1 day' when 'weekly' then interval '1 week'
                              when 'monthly' then interval '1 month' else interval '1 year' end;
      -- Step in local time so a 08:00 reminder stays at 08:00 across DST changes; skip missed
      -- occurrences so one notification is created, not one per missed day.
      v_next := (r.due_at at time zone v_tz) + v_step;
      while (v_next at time zone v_tz) <= now() loop
        v_next := v_next + v_step;
      end loop;
      update reminders set due_at = v_next at time zone v_tz, status = 'active', notified_at = null
       where id = r.id;
    end if;
  end loop;
  return n;
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function spend(uuid, text, text, text) from public, anon, authenticated;
    revoke execute on function refund_spend(text) from public, anon, authenticated;
    revoke execute on function record_growth_key(uuid, text, text) from public, anon, authenticated;
    revoke execute on function fire_due_reminders() from public, anon, authenticated;
  end if;
end $$;
