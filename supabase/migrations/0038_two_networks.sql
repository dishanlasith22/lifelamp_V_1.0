-- Mainnet and Testnet sites on one database and one API (admin decision, Dec 2026, Pi hackathon).
-- An account belongs to one Pi network: lifelamp.pro signs in 'mainnet' accounts, test.lifelamp.pro 'testnet'
-- ones. The same Pi user has two separate accounts, so points, payments, unlocks, ads and matches never mix.
-- Articles, categories and settings are shared.

alter table users add column if not exists network text not null default 'mainnet';
alter table users drop constraint if exists users_network_check;
alter table users add constraint users_network_check check (network in ('testnet', 'mainnet'));

alter table users drop constraint if exists users_pi_uid_key;
alter table users drop constraint if exists users_pi_username_key;
create unique index if not exists users_network_uid_key on users (network, pi_uid);
create unique index if not exists users_network_username_key on users (network, pi_username);

-- Admin switches (Settings -> Pi payments). Mainnet starts OFF: turn it on when the Mainnet app is ready.
insert into app_settings (key, value) values
  ('pi_mainnet_payments_enabled', 'false'),
  ('pi_testnet_payments_enabled', 'true')
on conflict (key) do nothing;

-- Matches and ads stay inside one network.
create or replace function find_matches(p_user_id uuid, p_intent_id uuid, p_limit int default 20)
returns table (intent_id uuid, kind text, type text, item_category text, title text, description text,
               photo_path text, region text, pi_username text, reputation_score int,
               same_region boolean, score double precision, request_status text)
language plpgsql stable as $$
declare
  me physical_intents;
begin
  select * into me from physical_intents
   where id = p_intent_id and user_id = p_user_id and deleted_at is null;
  if not found then raise exception 'INTENT_NOT_FOUND'; end if;
  if me.moderation_status <> 'approved' or me.status not in ('open', 'matched') then
    raise exception 'INTENT_NOT_ACTIVE';
  end if;

  return query
  with cand as (
    select o.*, ou.pi_username::text as uname, ou.reputation_score as rep,
           (me.region is not null and o.region = me.region) as same_reg,
           (o.item_category = me.item_category) as same_cat,
           ts_rank(o.search_tsv, plainto_tsquery('simple', me.title)) as ts,
           case when o.embedding is not null and me.embedding is not null
                then 1 - (o.embedding <=> me.embedding) else 0 end as sim
      from physical_intents o
      join users ou on ou.id = o.user_id
     where o.country = me.country
       and o.kind <> me.kind
       and o.type = me.type
       and o.user_id <> p_user_id
       and ou.network = (select x.network from users x where x.id = p_user_id)
       and o.moderation_status = 'approved'
       and o.status = 'open'
       and o.deleted_at is null
       and o.expires_at > now()
       and matching_block_reason(o.user_id) is null
       and not exists (select 1 from user_blocks b
                        where (b.blocker_id = p_user_id and b.blocked_id = o.user_id)
                           or (b.blocker_id = o.user_id and b.blocked_id = p_user_id))
  )
  select c.id, c.kind, c.type, c.item_category, c.title, c.description, c.photo_path,
         c.region, c.uname, c.rep, c.same_reg,
         (c.same_cat::int * 1.0 + c.ts * 2 + c.sim)::double precision,
         (select mr.status from match_requests mr
           where mr.need_intent_id = case when me.kind = 'need' then me.id else c.id end
             and mr.offer_intent_id = case when me.kind = 'offer' then me.id else c.id end)
    from cand c
   where c.same_cat or c.ts > 0 or c.sim >= 0.6
   order by c.same_reg desc, 12 desc, c.created_at desc
   limit greatest(1, least(p_limit, 50));
end $$;

create or replace function create_match_request(p_user_id uuid, p_my_intent uuid, p_their_intent uuid)
returns match_requests
language plpgsql as $$
declare
  mine physical_intents;
  theirs physical_intents;
  r match_requests;
begin
  perform assert_can_match(p_user_id);
  select * into mine from physical_intents where id = p_my_intent and user_id = p_user_id and deleted_at is null;
  if not found then raise exception 'INTENT_NOT_FOUND'; end if;
  select * into theirs from physical_intents where id = p_their_intent and deleted_at is null;
  if not found or theirs.user_id = p_user_id then raise exception 'INTENT_NOT_FOUND'; end if;
  if mine.moderation_status <> 'approved' or mine.status not in ('open', 'matched')
     or theirs.moderation_status <> 'approved' or theirs.status <> 'open' or theirs.expires_at <= now() then
    raise exception 'INTENT_NOT_ACTIVE';
  end if;
  if theirs.country <> mine.country or theirs.kind = mine.kind or theirs.type <> mine.type
     or (select network from users where id = theirs.user_id) <> (select network from users where id = p_user_id) then
    raise exception 'NOT_A_MATCH';
  end if;
  if matching_block_reason(theirs.user_id) is not null
     or exists (select 1 from user_blocks b where (b.blocker_id = p_user_id and b.blocked_id = theirs.user_id)
                                              or (b.blocker_id = theirs.user_id and b.blocked_id = p_user_id)) then
    raise exception 'USER_UNAVAILABLE';
  end if;
  -- The requester pays when the room opens; make sure they can before bothering the other person.
  if not can_afford(p_user_id, 'match_chat_open') then
    raise exception 'INSUFFICIENT_POINTS' using detail = json_build_object(
      'needed', coalesce((select (value ->> 'match_chat_open')::int from app_settings where key = 'point_costs'), 10))::text;
  end if;

  insert into match_requests (need_intent_id, offer_intent_id, requester_id, responder_id)
  values (case when mine.kind = 'need' then mine.id else theirs.id end,
          case when mine.kind = 'offer' then mine.id else theirs.id end,
          p_user_id, theirs.user_id)
  on conflict (need_intent_id, offer_intent_id) do nothing
  returning * into r;
  if r.id is null then raise exception 'ALREADY_REQUESTED'; end if;

  insert into notifications (user_id, type, payload)
  values (theirs.user_id, 'match_request', jsonb_build_object('request_id', r.id, 'title', theirs.title));
  return r;
end $$;

create or replace function assign_ad_slot(p_user uuid, p_slot int)
returns uuid language plpgsql as $$
declare v_ad uuid; v_country char(2); v_network text;
begin
  select ad_id into v_ad from ad_views where user_id = p_user and slot = p_slot;
  if found then return v_ad; end if;
  select country, network into v_country, v_network from users where id = p_user and deleted_at is null;
  if v_country is null then return null; end if;
  select a.id into v_ad
    from ads a
    join point_wallets w on w.user_id = a.owner_id and w.balance > 0
    join users o on o.id = a.owner_id and o.status = 'active' and o.deleted_at is null and o.network = v_network
   where a.status = 'approved' and a.ends_at > now() and a.points_spent < a.budget_points
     and a.country = v_country and a.owner_id <> p_user
     and exists (select 1 from user_categories uc where uc.user_id = p_user and uc.category_id = a.category_id
                    and uc.removed_at is null and uc.status = 'active')
     and not exists (select 1 from ad_views v where v.ad_id = a.id and v.user_id = p_user)
     and not exists (select 1 from user_blocks b where (b.blocker_id = p_user and b.blocked_id = a.owner_id)
                                                  or (b.blocker_id = a.owner_id and b.blocked_id = p_user))
   order by a.points_spent::numeric / a.budget_points, random()
   limit 1;
  if v_ad is null then return null; end if;
  insert into ad_views (ad_id, user_id, slot) values (v_ad, p_user, p_slot) on conflict do nothing;
  select ad_id into v_ad from ad_views where user_id = p_user and slot = p_slot;
  return v_ad;
end $$;

-- Money figures in the dashboard count Mainnet accounts only (test Pi is not income).
create or replace function admin_overview()
returns jsonb
language sql stable as $$
  with u as (select * from users where deleted_at is null),
  ai as (select * from ai_call_log where created_at >= now() - interval '30 days' and purpose <> 'unknown_key'),
  pay as (select * from pi_u2a_transactions where status = 'completed' and updated_at >= now() - interval '30 days'
            and user_id in (select id from users where network = 'mainnet')),
  led as (select * from points_ledger where created_at >= now() - interval '30 days'
            and user_id in (select id from users where network = 'mainnet'))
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
        'outstanding', (select coalesce(sum(balance), 0) from point_wallets where user_id in (select id from users where network = 'mainnet'))) from led),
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
        'id', f.id, 'pi_username', f.pi_username, 'network', f.network, 'role', f.role, 'status', f.status, 'country', f.country,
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
