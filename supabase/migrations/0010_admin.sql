-- 0010_admin.sql — M7: admin console (Section 13), account deletion & export (Section 12.5),
-- report resolution, retention jobs and indexes for admin queries.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
-- Last time the app was opened (updated at most once an hour from GET /me). Used for active-user counts.
alter table users add column if not exists last_seen_at timestamptz;
-- Status a match room had before a report froze it, so a dismissed report restores it exactly.
alter table match_rooms add column if not exists frozen_from text;

-- Optional Pi → USD estimate for the admin "cost vs revenue" view (null = unknown, shown in Pi only).
insert into app_settings (key, value) values ('pi_usd_estimate', 'null') on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Indexes for admin lists, dashboards and retention jobs
-- ---------------------------------------------------------------------------
create index if not exists users_created_idx on users (created_at) where deleted_at is null;
create index if not exists users_last_seen_idx on users (last_seen_at) where deleted_at is null;
create index if not exists users_username_trgm_idx on users using gin ((pi_username::text) gin_trgm_ops);
create index if not exists reports_status_idx on reports (status, created_at desc);
create index if not exists reports_target_idx on reports (target_type, target_id);
create index if not exists audit_log_created_idx on audit_log (created_at desc);
create index if not exists audit_log_actor_idx on audit_log (actor_id, created_at desc);
create index if not exists audit_log_action_idx on audit_log (action, created_at desc);
create index if not exists pi_tx_status_updated_idx on pi_u2a_transactions (status, updated_at);
create index if not exists pi_tx_created_idx on pi_u2a_transactions (created_at desc);
create index if not exists points_ledger_created_idx on points_ledger (created_at);
create index if not exists uda_day_idx on user_delivered_articles (delivered_on);
create index if not exists match_rooms_user_a_idx on match_rooms (user_a);
create index if not exists match_rooms_user_b_idx on match_rooms (user_b);
create index if not exists match_messages_sender_idx on match_messages (sender_id);
create index if not exists intents_review_idx on physical_intents (moderation_status, created_at) where deleted_at is null;
create index if not exists notifications_created_idx on notifications (created_at);
create index if not exists chat_messages_created_idx on chat_messages (created_at);

-- ---------------------------------------------------------------------------
-- report_target (0009) now remembers the room status before freezing it.
-- ---------------------------------------------------------------------------
create or replace function report_target(p_reporter uuid, p_type text, p_target_id text, p_reason text, p_details text)
returns jsonb
language plpgsql as $$
declare
  v_subject uuid;
  v_room uuid;
  v_reporters int;
  v_inserted boolean;
  v_intent physical_intents;
begin
  if p_type = 'user' then
    select id into v_subject from users where id::text = p_target_id;
  elsif p_type = 'intent' then
    select * into v_intent from physical_intents where id::text = p_target_id and deleted_at is null;
    v_subject := v_intent.user_id;
  elsif p_type = 'match_message' then
    select m.sender_id, m.room_id into v_subject, v_room
      from match_messages m join match_rooms r on r.id = m.room_id
     where m.id::text = p_target_id and p_reporter in (r.user_a, r.user_b);
  else
    raise exception 'INVALID_TARGET';
  end if;
  if v_subject is null then raise exception 'REPORT_TARGET_NOT_FOUND'; end if;
  if v_subject = p_reporter then raise exception 'CANNOT_REPORT_SELF'; end if;

  insert into reports (reporter_id, target_type, target_id, reason, details, subject_user_id)
  values (p_reporter, p_type, p_target_id, p_reason, p_details, v_subject)
  on conflict (reporter_id, target_type, target_id) do nothing;
  v_inserted := found;

  if v_room is not null then
    update match_rooms set frozen_from = status, status = 'frozen'
     where id = v_room and status in ('open', 'completed', 'closed');
  end if;
  if v_intent.id is not null and (p_reason in ('prohibited_item', 'sexual_content', 'possible_minor')
      or (select count(distinct reporter_id) from reports
           where target_type = 'intent' and target_id = p_target_id and status = 'open')
         >= setting_int('report_suspend_threshold', 3)) then
    update physical_intents set moderation_status = 'needs_review', updated_at = now() where id = v_intent.id;
  end if;

  if not v_inserted then return jsonb_build_object('status', 'already_reported'); end if;

  if p_reason = 'possible_minor' then
    update users set status = 'age_review' where id = v_subject and status = 'active';
  end if;
  select count(distinct reporter_id) into v_reporters from reports
   where subject_user_id = v_subject and created_at > now() - interval '30 days';
  if p_reason = 'sexual_content' or v_reporters >= setting_int('report_suspend_threshold', 3) then
    update users set matching_suspended_until = greatest(coalesce(matching_suspended_until, now()), now() + interval '30 days')
     where id = v_subject;
    insert into audit_log (actor_id, action, target_type, target_id, metadata)
    values (null, 'user.matching_auto_suspend', 'user', v_subject::text,
            jsonb_build_object('reason', p_reason, 'distinct_reporters', v_reporters));
  end if;
  return jsonb_build_object('status', 'reported', 'room_frozen', v_room is not null);
end $$;

-- ---------------------------------------------------------------------------
-- Report resolution (moderator+). Resolves every open report on the same target at once.
-- action: reputation −5 for the reported user (once per resolution, so mass reporting does not
-- multiply it), optional content removal and matching suspension. dismiss: a post sent back to review
-- by reports goes live again; a frozen room returns to the status it had.
-- ---------------------------------------------------------------------------
create or replace function resolve_report(p_actor uuid, p_report_id uuid, p_decision text,
                                          p_remove boolean default false, p_suspend_days int default 0)
returns jsonb
language plpgsql as $$
declare
  r reports;
  v_room uuid;
  v_n int;
begin
  if p_decision not in ('dismiss', 'action') then raise exception 'INVALID_DECISION'; end if;
  if coalesce(p_suspend_days, 0) < 0 or coalesce(p_suspend_days, 0) > 365 then raise exception 'INVALID_DAYS'; end if;
  select * into r from reports where id = p_report_id for update;
  if r.id is null then raise exception 'REPORT_NOT_FOUND'; end if;
  if r.target_type = 'article' then raise exception 'INVALID_TARGET'; end if;
  if r.status not in ('open', 'reviewing') then raise exception 'REPORT_ALREADY_RESOLVED'; end if;

  update reports set status = case when p_decision = 'action' then 'actioned' else 'dismissed' end,
                     resolved_by = p_actor, resolved_at = now()
   where target_type = r.target_type and target_id = r.target_id and status in ('open', 'reviewing');
  get diagnostics v_n = row_count;

  if r.target_type = 'match_message' then
    select room_id into v_room from match_messages where id::text = r.target_id;
  end if;

  if p_decision = 'action' then
    if r.subject_user_id is not null then
      update users set reputation_score = reputation_score - 5 where id = r.subject_user_id;
      if coalesce(p_suspend_days, 0) > 0 then
        update users set matching_suspended_until =
               greatest(coalesce(matching_suspended_until, now()), now() + make_interval(days => p_suspend_days))
         where id = r.subject_user_id;
      end if;
    end if;
    if p_remove and r.target_type = 'intent' then
      update physical_intents
         set moderation_status = 'rejected',
             status = case when status in ('open', 'matched') then 'withdrawn' else status end,
             updated_at = now()
       where id::text = r.target_id;
    end if;
    if p_remove and v_room is not null then
      update match_rooms set status = 'closed', frozen_from = null, closed_at = coalesce(closed_at, now())
       where id = v_room;
    end if;
  elsif r.target_type = 'intent' then
    update physical_intents set moderation_status = 'approved', updated_at = now()
     where id::text = r.target_id and moderation_status = 'needs_review' and deleted_at is null;
  end if;

  -- Unfreeze when no open report remains on any message of the room.
  if v_room is not null and not exists (
       select 1 from reports rep join match_messages mm on mm.id::text = rep.target_id
        where rep.target_type = 'match_message' and mm.room_id = v_room and rep.status in ('open', 'reviewing')) then
    update match_rooms set status = coalesce(frozen_from, case when closed_at is null then 'open' else 'closed' end),
                           frozen_from = null
     where id = v_room and status = 'frozen';
  end if;

  insert into audit_log (actor_id, action, target_type, target_id, metadata)
  values (p_actor, 'report.' || p_decision, r.target_type, r.target_id,
          jsonb_build_object('reports', v_n, 'remove', p_remove, 'suspend_days', p_suspend_days,
                             'subject_user_id', r.subject_user_id));
  return jsonb_build_object('resolved', v_n, 'status', case when p_decision = 'action' then 'actioned' else 'dismissed' end);
end $$;

-- ---------------------------------------------------------------------------
-- Admin points adjustment (super_admin): never below zero, ledger reason admin_adjust, audited.
-- A positive adjustment resumes paused extra categories like a top-up does.
-- ---------------------------------------------------------------------------
create or replace function admin_adjust_points(p_actor uuid, p_user_id uuid, p_delta int, p_note text)
returns bigint
language plpgsql as $$
declare
  v_balance bigint;
begin
  if p_delta = 0 or abs(p_delta) > 1000000 then raise exception 'INVALID_AMOUNT'; end if;
  if not exists (select 1 from users where id = p_user_id and deleted_at is null) then raise exception 'USER_NOT_FOUND'; end if;
  insert into point_wallets (user_id) values (p_user_id) on conflict do nothing;
  update point_wallets set balance = balance + p_delta, updated_at = now()
   where user_id = p_user_id and balance + p_delta >= 0
   returning balance into v_balance;
  if v_balance is null then
    raise exception 'INSUFFICIENT_POINTS' using detail = json_build_object('needed', -p_delta)::text;
  end if;
  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  values (p_user_id, p_delta, 'admin_adjust', 'admin', p_actor::text, v_balance, 'admin:' || gen_random_uuid());
  insert into audit_log (actor_id, action, target_type, target_id, metadata)
  values (p_actor, 'user.points_adjust', 'user', p_user_id::text,
          jsonb_build_object('delta', p_delta, 'note', p_note, 'balance_after', v_balance));
  if p_delta > 0 then perform resume_paused_categories(p_user_id); end if;
  return (select balance from point_wallets where user_id = p_user_id);
end $$;

-- ---------------------------------------------------------------------------
-- Users list for admins (search by username; filters). Never returns pi_uid.
-- ---------------------------------------------------------------------------
create or replace function admin_list_users(p_q text, p_status text, p_role text, p_country text,
                                            p_limit int default 50, p_offset int default 0)
returns jsonb
language sql stable as $$
  with f as (
    select u.* from users u
     where u.deleted_at is null
       and (p_q is null or p_q = '' or u.pi_username::text ilike
            '%' || replace(replace(replace(p_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
       and (p_status is null or u.status = p_status)
       and (p_role is null or u.role = p_role)
       and (p_country is null or u.country = p_country)
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'rows', coalesce((select jsonb_agg(row order by created_at desc) from (
      select jsonb_build_object(
        'id', f.id, 'pi_username', f.pi_username, 'role', f.role, 'status', f.status, 'country', f.country,
        'preferred_language', f.preferred_language, 'age_band', ag.key, 'life_situation', f.life_situation,
        'reputation_score', f.reputation_score, 'created_at', f.created_at, 'last_seen_at', f.last_seen_at,
        'balance', coalesce(w.balance, 0), 'ai_blocked', f.ai_blocked, 'ai_daily_cap', f.ai_daily_cap,
        'matching_suspended_until', f.matching_suspended_until) as row, f.created_at
      from f
      left join age_groups ag on ag.id = f.age_group_id
      left join point_wallets w on w.user_id = f.id
      order by f.created_at desc
      limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) x), '[]'::jsonb));
$$;

-- One admin user page in one call. No companion chat content (Section 12.5).
create or replace function admin_user_detail(p_user_id uuid)
returns jsonb
language sql stable as $$
  select case when u.id is null then null else jsonb_build_object(
    'user', jsonb_build_object(
      'id', u.id, 'pi_username', u.pi_username, 'role', u.role, 'status', u.status,
      'suspended_until', u.suspended_until, 'matching_suspended_until', u.matching_suspended_until,
      'country', u.country, 'region', u.region, 'preferred_language', u.preferred_language, 'timezone', u.timezone,
      'age_band', (select key from age_groups where id = u.age_group_id), 'life_situation', u.life_situation,
      'study_field', (select key from fields where id = u.study_field_id),
      'work_field', (select key from fields where id = u.work_field_id),
      'gender', u.gender, 'reputation_score', u.reputation_score, 'auto_tagging_enabled', u.auto_tagging_enabled,
      'ai_daily_cap', u.ai_daily_cap, 'ai_blocked', u.ai_blocked,
      'created_at', u.created_at, 'last_seen_at', u.last_seen_at,
      'adult_confirmed_at', u.adult_confirmed_at, 'terms_accepted_at', u.terms_accepted_at),
    'wallet', (select jsonb_build_object('balance', balance, 'lifetime_topped_up', lifetime_topped_up,
                                         'lifetime_spent', lifetime_spent, 'last_topup_at', last_topup_at)
                 from point_wallets where user_id = u.id),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'labels', c.labels,
                     'slot_source', uc.slot_source, 'status', uc.status, 'added_at', uc.added_at) order by uc.added_at)
                   from user_categories uc join life_categories c on c.id = uc.category_id
                  where uc.user_id = u.id and uc.removed_at is null), '[]'::jsonb),
    'counts', jsonb_build_object(
      'growth_keys', (select count(*) from user_growth_keys where user_id = u.id and deleted_at is null),
      'reminders', (select count(*) from reminders where user_id = u.id and status in ('active', 'snoozed')),
      'intents', (select count(*) from physical_intents where user_id = u.id and deleted_at is null),
      'lessons_delivered', (select count(*) from user_delivered_articles where user_id = u.id),
      'reports_against', (select count(*) from reports where subject_user_id = u.id),
      'open_reports_against', (select count(*) from reports where subject_user_id = u.id and status in ('open', 'reviewing')),
      'reports_filed', (select count(*) from reports where reporter_id = u.id),
      'safety_events', (select count(*) from safety_events where user_id = u.id)),
    'payments', coalesce((select jsonb_agg(p order by p.created_at desc) from (
        select pi_payment_id, package_id, amount, points_to_credit, status, txid, credited, created_at
          from pi_u2a_transactions where user_id = u.id order by created_at desc limit 20) p), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(l order by l.id desc) from (
        select id, delta, reason, ref_type, balance_after, created_at
          from points_ledger where user_id = u.id order by id desc limit 30) l), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(r order by r.created_at desc) from (
        select id, target_type, reason, status, created_at from reports
         where subject_user_id = u.id order by created_at desc limit 20) r), '[]'::jsonb)
  ) end
  from (select 1) one left join users u on u.id = p_user_id and u.deleted_at is null;
$$;

-- ---------------------------------------------------------------------------
-- Overview dashboard. Fixed windows (24 h / 7 d / 30 d). unknown_key log rows are not real calls.
-- DECISION: queries ai_call_log directly (indexed) instead of a 15-minute materialized view, so
-- admin totals always match the log exactly; fine at hackathon scale (revisit if the log gets large).
-- ---------------------------------------------------------------------------
create or replace function admin_overview()
returns jsonb
language sql stable as $$
  with u as (select * from users where deleted_at is null),
  ai as (select * from ai_call_log where created_at >= now() - interval '30 days' and purpose <> 'unknown_key'),
  pay as (select * from pi_u2a_transactions where status = 'completed' and updated_at >= now() - interval '30 days'),
  led as (select * from points_ledger where created_at >= now() - interval '30 days')
  select jsonb_build_object(
    'generated_at', now(),
    'users', (select jsonb_build_object(
        'total', count(*),
        'new_1d', count(*) filter (where created_at >= now() - interval '1 day'),
        'new_7d', count(*) filter (where created_at >= now() - interval '7 days'),
        'new_30d', count(*) filter (where created_at >= now() - interval '30 days'),
        'active_1d', count(*) filter (where last_seen_at >= now() - interval '1 day'),
        'active_7d', count(*) filter (where last_seen_at >= now() - interval '7 days'),
        'active_30d', count(*) filter (where last_seen_at >= now() - interval '30 days'),
        'age_review', count(*) filter (where status = 'age_review'),
        'suspended', count(*) filter (where status = 'suspended'),
        'banned', count(*) filter (where status = 'banned')) from u),
    'by_country', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'count', n) order by n desc, k) from (
        select coalesce(country, '—') k, count(*) n from u group by 1 order by 2 desc limit 10) x), '[]'::jsonb),
    'by_language', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'count', n) order by n desc, k) from (
        select preferred_language k, count(*) n from u group by 1) x), '[]'::jsonb),
    'by_age_band', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'count', n) order by s, k) from (
        select coalesce(ag.key, '—') k, min(coalesce(ag.sort_order, 999)) s, count(*) n
          from u left join age_groups ag on ag.id = u.age_group_id group by 1) x), '[]'::jsonb),
    'by_situation', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'count', n) order by n desc, k) from (
        select coalesce(life_situation, '—') k, count(*) n from u group by 1) x), '[]'::jsonb),
    'top_categories', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'labels', labels, 'count', n) order by n desc, k) from (
        select c.key k, c.labels, count(*) n
          from user_categories uc join life_categories c on c.id = uc.category_id join u on u.id = uc.user_id
         where uc.removed_at is null and not c.is_free_always
         group by c.key, c.labels order by 3 desc limit 10) x), '[]'::jsonb),
    'pi_received', (select jsonb_build_object(
        'd1', coalesce(sum(amount) filter (where updated_at >= now() - interval '1 day'), 0),
        'd7', coalesce(sum(amount) filter (where updated_at >= now() - interval '7 days'), 0),
        'd30', coalesce(sum(amount), 0),
        'count_30d', count(*)) from pay),
    'points', (select jsonb_build_object(
        'issued_7d', coalesce(sum(delta) filter (where delta > 0 and reason in ('topup', 'admin_adjust')
                                               and created_at >= now() - interval '7 days'), 0),
        'issued_30d', coalesce(sum(delta) filter (where delta > 0 and reason in ('topup', 'admin_adjust')), 0),
        'spent_7d', coalesce(-sum(delta) filter (where reason not in ('topup', 'admin_adjust')
                                               and created_at >= now() - interval '7 days'), 0),
        'spent_30d', coalesce(-sum(delta) filter (where reason not in ('topup', 'admin_adjust')), 0),
        'outstanding', (select coalesce(sum(balance), 0) from point_wallets)) from led),
    'ai', (select jsonb_build_object(
        'calls_1d', count(*) filter (where created_at >= now() - interval '1 day'),
        'calls_7d', count(*) filter (where created_at >= now() - interval '7 days'),
        'calls_30d', count(*),
        'tokens_1d', coalesce(sum(total_tokens) filter (where created_at >= now() - interval '1 day'), 0),
        'tokens_7d', coalesce(sum(total_tokens) filter (where created_at >= now() - interval '7 days'), 0),
        'tokens_30d', coalesce(sum(total_tokens), 0),
        'cost_1d', coalesce(sum(est_cost_usd) filter (where created_at >= now() - interval '1 day'), 0),
        'cost_7d', coalesce(sum(est_cost_usd) filter (where created_at >= now() - interval '7 days'), 0),
        'cost_30d', coalesce(sum(est_cost_usd), 0),
        'failures_7d', count(*) filter (where not coalesce(success, false) and created_at >= now() - interval '7 days'))
        from ai),
    'ai_by_purpose', coalesce((select jsonb_agg(jsonb_build_object('key', purpose, 'calls', n, 'tokens', t, 'cost', c) order by c desc nulls last, n desc) from (
        select purpose, count(*) n, coalesce(sum(total_tokens), 0) t, coalesce(sum(est_cost_usd), 0) c from ai group by 1) x), '[]'::jsonb),
    'ai_by_role', coalesce((select jsonb_agg(jsonb_build_object('key', r, 'calls', n, 'tokens', t, 'cost', c) order by n desc) from (
        select coalesce(ai_role, 'auto') r, count(*) n, coalesce(sum(total_tokens), 0) t, coalesce(sum(est_cost_usd), 0) c
          from ai where purpose = 'chat' group by 1) x), '[]'::jsonb),
    'ai_daily', (select jsonb_agg(jsonb_build_object('day', d::date, 'calls', coalesce(x.n, 0), 'cost', coalesce(x.c, 0)) order by d)
        from generate_series(current_date - 29, current_date, interval '1 day') d
        left join (select created_at::date dd, count(*) n, sum(est_cost_usd) c from ai group by 1) x on x.dd = d::date),
    'feed', (select jsonb_build_object(
        'deliveries_30d', (select count(*) from user_delivered_articles where delivered_on >= current_date - 30),
        'generations_30d', (select count(*) from ai where purpose in ('article', 'translation') and success),
        'approved_articles', (select count(*) from articles_library where status = 'approved' and deleted_at is null))),
    'queues', jsonb_build_object(
        'draft_articles', (select count(*) from articles_library where status = 'draft' and deleted_at is null),
        'article_reports', (select count(*) from reports where target_type = 'article' and status in ('open', 'reviewing')),
        'open_reports', (select count(*) from reports where target_type <> 'article' and status in ('open', 'reviewing')),
        'intents_review', (select count(*) from physical_intents where moderation_status = 'needs_review' and deleted_at is null),
        'frozen_rooms', (select count(*) from match_rooms where status = 'frozen'),
        'age_review', (select count(*) from u where status = 'age_review')),
    'payments', jsonb_build_object(
        'failed_7d', (select count(*) from pi_u2a_transactions where status = 'failed' and updated_at >= now() - interval '7 days'),
        'cancelled_7d', (select count(*) from pi_u2a_transactions where status = 'cancelled' and updated_at >= now() - interval '7 days'),
        'stuck', (select count(*) from pi_u2a_transactions where status in ('created', 'approved') and updated_at < now() - interval '10 minutes'))
  );
$$;

-- Per-user AI usage (Section 13.2): calls, tokens and cost by purpose, role and day, plus points spent
-- and Pi paid in the same window (cost vs revenue).
create or replace function admin_user_ai_usage(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql stable as $$
  with l as (select * from ai_call_log
              where user_id = p_user_id and created_at >= p_from and created_at < p_to and purpose <> 'unknown_key')
  select jsonb_build_object(
    'totals', (select jsonb_build_object('calls', count(*),
        'input_tokens', coalesce(sum(input_tokens), 0), 'output_tokens', coalesce(sum(output_tokens), 0),
        'total_tokens', coalesce(sum(total_tokens), 0), 'cost_usd', coalesce(sum(est_cost_usd), 0),
        'failures', count(*) filter (where not coalesce(success, false))) from l),
    'by_purpose', coalesce((select jsonb_agg(jsonb_build_object('key', purpose, 'calls', n, 'input_tokens', i,
        'output_tokens', o, 'cost', c) order by n desc) from (
        select purpose, count(*) n, coalesce(sum(input_tokens), 0) i, coalesce(sum(output_tokens), 0) o,
               coalesce(sum(est_cost_usd), 0) c from l group by 1) x), '[]'::jsonb),
    'by_role', coalesce((select jsonb_agg(jsonb_build_object('key', r, 'calls', n, 'tokens', t, 'cost', c) order by n desc) from (
        select coalesce(ai_role, 'auto') r, count(*) n, coalesce(sum(total_tokens), 0) t, coalesce(sum(est_cost_usd), 0) c
          from l where purpose = 'chat' group by 1) x), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'calls', n, 'tokens', t, 'cost', c) order by d) from (
        select created_at::date d, count(*) n, coalesce(sum(total_tokens), 0) t, coalesce(sum(est_cost_usd), 0) c
          from l group by 1) x), '[]'::jsonb),
    'points_spent', (select coalesce(-sum(delta), 0) from points_ledger
                      where user_id = p_user_id and created_at >= p_from and created_at < p_to
                        and reason not in ('topup', 'admin_adjust')),
    'pi_paid', (select coalesce(sum(amount), 0) from pi_u2a_transactions
                 where user_id = p_user_id and status = 'completed' and updated_at >= p_from and updated_at < p_to),
    'calls_today', (select count(*) from ai_call_log where user_id = p_user_id and purpose <> 'unknown_key'
                     and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc')
  );
$$;

-- Top users by tokens in a window; flagged when far above the average (> 5×) of users with any calls.
create or replace function admin_ai_top(p_from timestamptz, p_to timestamptz, p_limit int default 50)
returns jsonb
language sql stable as $$
  with per as (
    select user_id, count(*) calls, coalesce(sum(total_tokens), 0) tokens, coalesce(sum(est_cost_usd), 0) cost
      from ai_call_log
     where user_id is not null and created_at >= p_from and created_at < p_to and purpose <> 'unknown_key'
     group by user_id),
  stats as (select avg(tokens) avg_tokens, count(*) n from per)
  select jsonb_build_object(
    'average_tokens', (select coalesce(round(avg_tokens), 0) from stats),
    'users_with_calls', (select n from stats),
    'rows', coalesce((select jsonb_agg(row order by tokens desc) from (
      select jsonb_build_object(
          'user_id', per.user_id, 'pi_username', u.pi_username, 'calls', per.calls, 'tokens', per.tokens,
          'cost_usd', per.cost, 'ai_daily_cap', u.ai_daily_cap, 'ai_blocked', u.ai_blocked,
          'pi_paid', (select coalesce(sum(amount), 0) from pi_u2a_transactions t
                       where t.user_id = per.user_id and t.status = 'completed'
                         and t.updated_at >= p_from and t.updated_at < p_to),
          'flagged', (select n from stats) > 1 and per.tokens > 5 * (select avg_tokens from stats)) as row,
        per.tokens
      from per join users u on u.id = per.user_id
      order by per.tokens desc
      limit least(greatest(p_limit, 1), 200)) x), '[]'::jsonb));
$$;

-- Content coverage heatmap: per category × active age band, how many of the category's topics have an
-- approved lesson 1 in the language (any country / situation).
create or replace function admin_coverage(p_language text)
returns jsonb
language sql stable as $$
  with bands as (select id, key, sort_order from age_groups where active),
  cats as (
    select c.id, c.key, c.labels, c.sort_order, count(t.topic_key) total
      from life_categories c
      join category_topics ct on ct.category_id = c.id
      join taxonomy_topics t on t.topic_key = ct.topic_key and t.active
     where c.active and c.deleted_at is null
     group by c.id),
  cov as (
    select ct.category_id, a.age_group_id, count(distinct a.topic_key) covered
      from category_topics ct
      join articles_library a on a.topic_key = ct.topic_key and a.status = 'approved' and a.deleted_at is null
                             and a.language = p_language and a.lesson_index = 1
     group by 1, 2)
  select jsonb_build_object(
    'language', p_language,
    'bands', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'key', key) order by sort_order) from bands), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'key', c.key, 'labels', c.labels, 'total', c.total,
        'cells', coalesce((select jsonb_agg(jsonb_build_object('band_id', b.id, 'covered', coalesce(cov.covered, 0))
                                            order by b.sort_order)
                             from bands b left join cov on cov.category_id = c.id and cov.age_group_id = b.id), '[]'::jsonb))
        order by c.sort_order, c.key) from cats c), '[]'::jsonb));
$$;

-- Copy approved articles from an old age band to a new one (Section 2A.1) so cached content is not lost.
-- Masters first, then translations re-linked to the new masters. Existing rows at a key are never touched.
create or replace function copy_band_articles(p_actor uuid, p_from uuid, p_to uuid)
returns int
language plpgsql as $$
declare
  n int;
  m int;
begin
  if p_from = p_to then raise exception 'SAME_BAND'; end if;
  if not exists (select 1 from age_groups where id = p_from) or not exists (select 1 from age_groups where id = p_to) then
    raise exception 'AGE_GROUP_NOT_FOUND';
  end if;
  insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
         title, summary, body_md, theory_name, discipline, source_refs, confidence, quiz, action_step, dimension_tags,
         status, reviewed_by, reviewed_at, generated_by_model, prompt_version, translated_from_id, machine_translated)
  select a.topic_key, a.feed_type, p_to, a.life_situation, a.country, a.language, a.lesson_index,
         a.title, a.summary, a.body_md, a.theory_name, a.discipline, a.source_refs, a.confidence, a.quiz, a.action_step,
         a.dimension_tags, a.status, a.reviewed_by, a.reviewed_at, a.generated_by_model, a.prompt_version, null,
         a.machine_translated
    from articles_library a
   where a.age_group_id = p_from and a.status = 'approved' and a.deleted_at is null and a.translated_from_id is null
     and not exists (select 1 from articles_library b
                      where b.deleted_at is null and b.topic_key = a.topic_key and b.age_group_id = p_to
                        and b.life_situation = a.life_situation and b.country = a.country
                        and b.language = a.language and b.lesson_index = a.lesson_index);
  get diagnostics n = row_count;

  insert into articles_library (topic_key, feed_type, age_group_id, life_situation, country, language, lesson_index,
         title, summary, body_md, theory_name, discipline, source_refs, confidence, quiz, action_step, dimension_tags,
         status, reviewed_by, reviewed_at, generated_by_model, prompt_version, translated_from_id, machine_translated)
  select t.topic_key, t.feed_type, p_to, t.life_situation, t.country, t.language, t.lesson_index,
         t.title, t.summary, t.body_md, t.theory_name, t.discipline, t.source_refs, t.confidence, t.quiz, t.action_step,
         t.dimension_tags, t.status, t.reviewed_by, t.reviewed_at, t.generated_by_model, t.prompt_version, nm.id,
         t.machine_translated
    from articles_library t
    join articles_library om on om.id = t.translated_from_id
    join articles_library nm on nm.age_group_id = p_to and nm.deleted_at is null and nm.translated_from_id is null
                            and nm.topic_key = om.topic_key and nm.life_situation = om.life_situation
                            and nm.country = om.country and nm.language = om.language
                            and nm.lesson_index = om.lesson_index
   where t.age_group_id = p_from and t.status = 'approved' and t.deleted_at is null
     and not exists (select 1 from articles_library b
                      where b.deleted_at is null and b.topic_key = t.topic_key and b.age_group_id = p_to
                        and b.life_situation = t.life_situation and b.country = t.country
                        and b.language = t.language and b.lesson_index = t.lesson_index);
  get diagnostics m = row_count;

  insert into audit_log (actor_id, action, target_type, target_id, metadata)
  values (p_actor, 'age_group.copy_articles', 'age_group', p_to::text,
          jsonb_build_object('from', p_from, 'copied', n + m));
  return n + m;
end $$;

-- ---------------------------------------------------------------------------
-- Account deletion (Section 12.5). Immediate, in one transaction:
--   hard-deletes chat, growth keys, reflections, reminders, notifications, plan, categories, lesson history;
--   anonymises the user row (pi_uid/username replaced, profile cleared) so payment and points records stay
--   for accounting without identity; posts and match messages are removed unless an open report needs them.
-- DECISION: immediate instead of "within 7 days": less data kept, and nothing to schedule.
-- Returns the photo paths the server must delete from storage.
-- ---------------------------------------------------------------------------
create or replace function delete_user_account(p_user_id uuid)
returns jsonb
language plpgsql as $$
declare
  v_photos text[];
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select coalesce(array_agg(i.photo_path) filter (where i.photo_path is not null), '{}') into v_photos
    from physical_intents i
   where i.user_id = p_user_id
     and not exists (select 1 from reports r where r.target_type = 'intent' and r.target_id = i.id::text
                      and r.status in ('open', 'reviewing'));
  update physical_intents i
     set title = '[deleted]', description = null, photo_path = null, embedding = null,
         status = case when status in ('open', 'matched') then 'withdrawn' else status end,
         deleted_at = coalesce(deleted_at, now()), updated_at = now()
   where i.user_id = p_user_id
     and not exists (select 1 from reports r where r.target_type = 'intent' and r.target_id = i.id::text
                      and r.status in ('open', 'reviewing'));
  -- Posts under an open report: hidden, content kept for the review.
  update physical_intents set status = case when status in ('open', 'matched') then 'withdrawn' else status end,
                              deleted_at = coalesce(deleted_at, now()), updated_at = now()
   where user_id = p_user_id and deleted_at is null;

  update match_requests set status = 'cancelled', updated_at = now()
   where status = 'pending' and p_user_id in (requester_id, responder_id);
  update match_rooms set status = 'closed', closed_at = now() where status = 'open' and p_user_id in (user_a, user_b);
  delete from match_messages m
   where m.sender_id = p_user_id
     and not exists (select 1 from reports rep join match_messages mm on mm.id::text = rep.target_id
                      where rep.target_type = 'match_message' and mm.room_id = m.room_id
                        and rep.status in ('open', 'reviewing'));
  delete from user_blocks where p_user_id in (blocker_id, blocked_id);

  delete from chat_sessions where user_id = p_user_id;
  delete from user_growth_keys where user_id = p_user_id;
  delete from weekly_reflections where user_id = p_user_id;
  delete from reminders where user_id = p_user_id;
  delete from notifications where user_id = p_user_id;
  delete from user_plan_nodes where user_id = p_user_id;
  delete from user_dimension_scores where user_id = p_user_id;
  delete from user_categories where user_id = p_user_id;
  delete from user_article_progress where user_id = p_user_id;
  delete from user_delivered_articles where user_id = p_user_id;
  delete from weekly_usage where user_id = p_user_id;
  delete from usage_events where user_id = p_user_id;
  update safety_events set user_id = null where user_id = p_user_id;
  update ai_call_log set user_id = null where user_id = p_user_id;

  update users set
    pi_uid = 'deleted:' || id, pi_username = 'deleted_' || replace(id::text, '-', ''),
    age_group_id = null, life_situation = null, study_field_id = null, work_field_id = null, gender = null,
    country = null, region = null, auto_tagging_enabled = false, role = 'user', ai_daily_cap = null,
    deleted_at = now()
   where id = p_user_id;

  insert into audit_log (actor_id, action, target_type, target_id, metadata)
  values (p_user_id, 'user.delete_account', 'user', p_user_id::text, null);
  return jsonb_build_object('photos', to_jsonb(v_photos));
end $$;

-- Data export (Section 12.5): the user's own data as JSON. Never includes other people's messages.
create or replace function export_user_data(p_user_id uuid)
returns jsonb
language sql stable as $$
  select case when u.id is null then null else jsonb_build_object(
    'exported_at', now(),
    'profile', jsonb_build_object(
      'pi_username', u.pi_username, 'age_band', (select key from age_groups where id = u.age_group_id),
      'life_situation', u.life_situation, 'study_field', (select key from fields where id = u.study_field_id),
      'work_field', (select key from fields where id = u.work_field_id), 'gender', u.gender, 'country', u.country,
      'region', u.region, 'preferred_language', u.preferred_language, 'timezone', u.timezone,
      'auto_tagging_enabled', u.auto_tagging_enabled, 'adult_confirmed_at', u.adult_confirmed_at,
      'terms_accepted_at', u.terms_accepted_at, 'reputation_score', u.reputation_score, 'status', u.status,
      'created_at', u.created_at),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('category', c.key, 'slot_source', uc.slot_source,
        'status', uc.status, 'added_at', uc.added_at, 'removed_at', uc.removed_at) order by uc.added_at)
        from user_categories uc join life_categories c on c.id = uc.category_id where uc.user_id = u.id), '[]'::jsonb),
    'growth_keys', coalesce((select jsonb_agg(jsonb_build_object('topic_key', topic_key, 'signal', signal,
        'strength', strength, 'muted', muted, 'first_detected_at', first_detected_at,
        'last_detected_at', last_detected_at) order by first_detected_at)
        from user_growth_keys where user_id = u.id and deleted_at is null), '[]'::jsonb),
    'chat', coalesce((select jsonb_agg(jsonb_build_object('role', m.role, 'ai_role', m.ai_role, 'content', m.content,
        'input_mode', m.input_mode, 'created_at', m.created_at) order by m.created_at, m.id)
        from chat_messages m join chat_sessions s on s.id = m.session_id where s.user_id = u.id), '[]'::jsonb),
    'reminders', coalesce((select jsonb_agg(jsonb_build_object('text', text, 'due_at', due_at, 'repeat', repeat,
        'status', status, 'source', source, 'created_at', created_at) order by created_at)
        from reminders where user_id = u.id), '[]'::jsonb),
    'lessons', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'topic_key', a.topic_key,
        'delivered_on', d.delivered_on, 'feedback', d.feedback, 'quiz_score', p.quiz_score,
        'action_done', p.action_done, 'completed_at', p.completed_at) order by d.delivered_on)
        from user_delivered_articles d join articles_library a on a.id = d.article_id
        left join user_article_progress p on p.user_id = d.user_id and p.article_id = d.article_id
       where d.user_id = u.id), '[]'::jsonb),
    'life_plan', jsonb_build_object(
      'nodes', coalesce((select jsonb_agg(jsonb_build_object('dimension', tn.dimension_key, 'title', tn.title,
          'status', n.status, 'personalized_text', n.personalized_text, 'completed_at', n.completed_at) order by tn.sort_order)
          from user_plan_nodes n join plan_template_nodes tn on tn.id = n.template_node_id where n.user_id = u.id), '[]'::jsonb),
      'dimension_scores', coalesce((select jsonb_agg(jsonb_build_object('dimension', dimension_key, 'points', points,
          'level', level)) from user_dimension_scores where user_id = u.id), '[]'::jsonb),
      'reflections', coalesce((select jsonb_agg(jsonb_build_object('week_start', week_start, 'answers', answers) order by week_start)
          from weekly_reflections where user_id = u.id), '[]'::jsonb)),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'type', type, 'item_category', item_category,
        'title', title, 'description', description, 'region', region, 'moderation_status', moderation_status,
        'status', status, 'created_at', created_at) order by created_at)
        from physical_intents where user_id = u.id and deleted_at is null), '[]'::jsonb),
    'match_messages_sent', coalesce((select jsonb_agg(jsonb_build_object('room_id', room_id, 'content', content,
        'created_at', created_at) order by created_at) from match_messages where sender_id = u.id), '[]'::jsonb),
    'match_feedback_given', coalesce((select jsonb_agg(jsonb_build_object('room_id', room_id, 'rating', rating,
        'tag', tag, 'created_at', created_at)) from match_feedback where from_user = u.id), '[]'::jsonb),
    'reports_filed', coalesce((select jsonb_agg(jsonb_build_object('target_type', target_type, 'reason', reason,
        'details', details, 'status', status, 'created_at', created_at) order by created_at)
        from reports where reporter_id = u.id), '[]'::jsonb),
    'wallet', (select jsonb_build_object('balance', balance, 'lifetime_topped_up', lifetime_topped_up,
        'lifetime_spent', lifetime_spent) from point_wallets where user_id = u.id),
    'points_ledger', coalesce((select jsonb_agg(jsonb_build_object('delta', delta, 'reason', reason,
        'balance_after', balance_after, 'created_at', created_at) order by id) from points_ledger where user_id = u.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('amount_pi', amount, 'package_id', package_id,
        'points', points_to_credit, 'status', status, 'txid', txid, 'created_at', created_at) order by created_at)
        from pi_u2a_transactions where user_id = u.id), '[]'::jsonb)
  ) end
  from (select 1) one left join users u on u.id = p_user_id and u.deleted_at is null;
$$;

-- ---------------------------------------------------------------------------
-- Retention: read notifications after 30 days, any notification after 180 days.
-- ---------------------------------------------------------------------------
create or replace function purge_old_notifications()
returns int
language sql as $$
  with x as (
    delete from notifications
     where (read_at is not null and read_at < now() - interval '30 days')
        or created_at < now() - interval '180 days'
    returning 1)
  select count(*)::int from x;
$$;

-- Suspensions with an end date are lifted automatically (hourly job).
create or replace function lift_expired_suspensions()
returns int
language sql as $$
  with x as (
    update users set status = 'active', suspended_until = null
     where status = 'suspended' and suspended_until is not null and suspended_until <= now() and deleted_at is null
    returning 1)
  select count(*)::int from x;
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function lift_expired_suspensions() from public, anon, authenticated;
    revoke execute on function report_target(uuid, text, text, text, text) from public, anon, authenticated;
    revoke execute on function resolve_report(uuid, uuid, text, boolean, int) from public, anon, authenticated;
    revoke execute on function admin_adjust_points(uuid, uuid, int, text) from public, anon, authenticated;
    revoke execute on function admin_list_users(text, text, text, text, int, int) from public, anon, authenticated;
    revoke execute on function admin_user_detail(uuid) from public, anon, authenticated;
    revoke execute on function admin_overview() from public, anon, authenticated;
    revoke execute on function admin_user_ai_usage(uuid, timestamptz, timestamptz) from public, anon, authenticated;
    revoke execute on function admin_ai_top(timestamptz, timestamptz, int) from public, anon, authenticated;
    revoke execute on function admin_coverage(text) from public, anon, authenticated;
    revoke execute on function copy_band_articles(uuid, uuid, uuid) from public, anon, authenticated;
    revoke execute on function delete_user_account(uuid) from public, anon, authenticated;
    revoke execute on function export_user_data(uuid) from public, anon, authenticated;
    revoke execute on function purge_old_notifications() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
