-- 0009: Goods & help matching (Objective 3, Section 11).
-- Intent posting limits, same-country matching, opt-in match requests → rooms, reports,
-- reputation, auto-suspension, expiry & purge. Idempotent.

alter table users add column if not exists matching_suspended_until timestamptz;
alter table reports add column if not exists subject_user_id uuid references users(id) on delete set null;
create index if not exists reports_subject_idx on reports (subject_user_id, created_at);
create index if not exists physical_intents_user_idx on physical_intents (user_id, created_at desc);
create index if not exists match_requests_responder_idx on match_requests (responder_id, status);
create index if not exists match_requests_requester_idx on match_requests (requester_id, status);

insert into app_settings (key, value) values
  ('intents_per_day', '3'),
  ('reputation_min_to_post', '-5')
on conflict (key) do nothing;

-- Private bucket for intent photos (served only via short-lived signed URLs).
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('intent-photos', 'intent-photos', false)
    on conflict (id) do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- matching_block_reason: why a user may not use matching right now (null = allowed).
-- ---------------------------------------------------------------------------
create or replace function matching_block_reason(p_user_id uuid, p_posting boolean default false)
returns text
language sql stable as $$
  select case
    when u.id is null or u.deleted_at is not null then 'USER_NOT_FOUND'
    when u.status = 'age_review' then 'ACCOUNT_UNDER_REVIEW'
    when u.status <> 'active' then 'ACCOUNT_RESTRICTED'
    when u.matching_suspended_until > now() then 'MATCHING_SUSPENDED'
    when u.country is null then 'PROFILE_INCOMPLETE'
    when p_posting and u.reputation_score < setting_int('reputation_min_to_post', -5) then 'REPUTATION_TOO_LOW'
    else null end
  from (select 1) x left join users u on u.id = p_user_id;
$$;

create or replace function assert_can_match(p_user_id uuid, p_posting boolean default false)
returns void
language plpgsql as $$
declare v text := matching_block_reason(p_user_id, p_posting);
begin
  if v is not null then raise exception '%', v; end if;
end $$;

-- Posting guard (cheap, before any AI call): status + 3 posts per rolling 24 h.
create or replace function assert_can_post_intent(p_user_id uuid)
returns void
language plpgsql as $$
begin
  perform assert_can_match(p_user_id, true);
  if (select count(*) from physical_intents
       where user_id = p_user_id and created_at > now() - interval '24 hours')
     >= setting_int('intents_per_day', 3) then
    raise exception 'INTENT_DAILY_LIMIT';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- insert_intent: re-checks the guard atomically (user row lock), inserts the moderated intent.
-- A prohibited rejection counts toward auto-suspension: >= 3 in 7 days → matching paused 7 days.
-- ---------------------------------------------------------------------------
create or replace function insert_intent(
  p_user_id uuid, p_kind text, p_type text, p_item_category text, p_title text, p_description text,
  p_photo_path text, p_moderation_status text, p_reasons text[], p_prohibited boolean)
returns physical_intents
language plpgsql as $$
declare
  u users;
  r physical_intents;
  v_recent int;
begin
  select * into u from users where id = p_user_id for update;
  perform assert_can_post_intent(p_user_id);

  insert into physical_intents (user_id, kind, type, item_category, title, description, photo_path,
                                country, region, moderation_status, moderation_reasons)
  values (p_user_id, p_kind, p_type, p_item_category, p_title, p_description, p_photo_path,
          u.country, u.region, p_moderation_status, coalesce(p_reasons, '{}'))
  returning * into r;

  if p_prohibited then
    select count(*) into v_recent from physical_intents
     where user_id = p_user_id and moderation_status = 'rejected'
       and 'prohibited' = any(moderation_reasons) and created_at > now() - interval '7 days';
    if v_recent >= 3 then
      update users set matching_suspended_until = greatest(coalesce(matching_suspended_until, now()), now() + interval '7 days')
       where id = p_user_id;
      insert into notifications (user_id, type, payload)
      values (p_user_id, 'matching_suspended', jsonb_build_object('days', 7, 'reason', 'prohibited_items'));
      insert into audit_log (actor_id, action, target_type, target_id, metadata)
      values (null, 'user.matching_auto_suspend', 'user', p_user_id::text, jsonb_build_object('reason', 'prohibited_items', 'count', v_recent));
    end if;
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- find_matches: same country only, opposite kind, same type (item/help), approved & open,
-- not own, not blocked either way, other user active and allowed to match. Never GPS.
-- Ranked: same region first, then relevance (category, text, embedding similarity).
-- ---------------------------------------------------------------------------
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

-- Can the user pay for an action (free allowance left or enough points)? No charge.
create or replace function can_afford(p_user_id uuid, p_action text)
returns boolean
language plpgsql stable as $$
declare
  m record;
  v_week date;
  v_used int;
  v_free int;
  v_cost int;
begin
  select * into m from spend_action_meta(p_action);
  v_week := user_week_start((select timezone from users where id = p_user_id));
  execute format('select %I from weekly_usage where user_id = $1 and week_start = $2', m.usage_col)
    into v_used using p_user_id, v_week;
  select coalesce((value ->> m.free_key)::int, 0) into v_free from app_settings where key = 'weekly_free';
  if coalesce(v_used, 0) < coalesce(v_free, 0) then return true; end if;
  select coalesce((value ->> m.cost_key)::int, 1) into v_cost from app_settings where key = 'point_costs';
  return coalesce((select balance from point_wallets where user_id = p_user_id), 0) >= coalesce(v_cost, 1);
end $$;

-- ---------------------------------------------------------------------------
-- Match requests (opt-in on both sides).
-- ---------------------------------------------------------------------------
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
  if theirs.country <> mine.country or theirs.kind = mine.kind or theirs.type <> mine.type then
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

-- Responder accepts → requester is charged (free allowance first) → room opens. Charged once.
create or replace function accept_match_request(p_user_id uuid, p_request_id uuid)
returns jsonb
language plpgsql as $$
declare
  r match_requests;
  v_room uuid;
begin
  select * into r from match_requests where id = p_request_id and responder_id = p_user_id for update;
  if not found then raise exception 'REQUEST_NOT_FOUND'; end if;
  if r.status = 'accepted' then
    return jsonb_build_object('status', 'accepted',
                              'room_id', (select id from match_rooms where match_request_id = r.id));
  end if;
  if r.status <> 'pending' then raise exception 'REQUEST_NOT_PENDING'; end if;
  perform assert_can_match(p_user_id);
  if matching_block_reason(r.requester_id) is not null
     or exists (select 1 from user_blocks b where (b.blocker_id = r.requester_id and b.blocked_id = p_user_id)
                                              or (b.blocker_id = p_user_id and b.blocked_id = r.requester_id)) then
    raise exception 'USER_UNAVAILABLE';
  end if;

  begin
    perform spend(r.requester_id, 'match_chat_open', r.id::text, 'match_open:' || r.id);
  exception when raise_exception then
    if sqlerrm <> 'INSUFFICIENT_POINTS' then raise; end if;
    insert into notifications (user_id, type, payload)
    values (r.requester_id, 'match_needs_points', jsonb_build_object('request_id', r.id));
    return jsonb_build_object('status', 'requester_cannot_pay');
  end;

  update match_requests set status = 'accepted', updated_at = now() where id = r.id;
  insert into match_rooms (match_request_id, user_a, user_b)
  values (r.id, r.requester_id, r.responder_id) returning id into v_room;
  update physical_intents set status = 'matched', updated_at = now()
   where id in (r.need_intent_id, r.offer_intent_id) and status = 'open';
  insert into notifications (user_id, type, payload)
  values (r.requester_id, 'match_accepted', jsonb_build_object('room_id', v_room));
  return jsonb_build_object('status', 'accepted', 'room_id', v_room);
end $$;

create or replace function respond_match_request(p_user_id uuid, p_request_id uuid, p_action text)
returns void
language plpgsql as $$
declare r match_requests;
begin
  select * into r from match_requests where id = p_request_id for update;
  if not found then raise exception 'REQUEST_NOT_FOUND'; end if;
  if p_action = 'decline' and r.responder_id = p_user_id and r.status = 'pending' then
    update match_requests set status = 'declined', updated_at = now() where id = r.id;
  elsif p_action = 'cancel' and r.requester_id = p_user_id and r.status = 'pending' then
    update match_requests set status = 'cancelled', updated_at = now() where id = r.id;
  else
    raise exception 'REQUEST_NOT_PENDING';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Rooms: finish (complete / close) and feedback → reputation (+1 / −2).
-- ---------------------------------------------------------------------------
create or replace function finish_match_room(p_user_id uuid, p_room_id uuid, p_action text)
returns void
language plpgsql as $$
declare
  rm match_rooms;
  rq match_requests;
begin
  select * into rm from match_rooms where id = p_room_id and p_user_id in (user_a, user_b) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if rm.status <> 'open' then raise exception 'ROOM_NOT_OPEN'; end if;
  select * into rq from match_requests where id = rm.match_request_id;
  if p_action = 'complete' then
    update match_rooms set status = 'completed', closed_at = now() where id = rm.id;
    update physical_intents set status = 'completed', updated_at = now()
     where id in (rq.need_intent_id, rq.offer_intent_id);
  else
    update match_rooms set status = 'closed', closed_at = now() where id = rm.id;
    -- Not completed: the posts go back to matching (if they have not expired).
    update physical_intents set status = case when expires_at > now() then 'open' else 'expired' end, updated_at = now()
     where id in (rq.need_intent_id, rq.offer_intent_id) and status = 'matched';
  end if;
end $$;

create or replace function leave_match_feedback(p_user_id uuid, p_room_id uuid, p_rating smallint, p_tag text)
returns void
language plpgsql as $$
declare
  rm match_rooms;
  v_other uuid;
begin
  select * into rm from match_rooms where id = p_room_id and p_user_id in (user_a, user_b);
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if rm.status <> 'completed' then raise exception 'ROOM_NOT_COMPLETED'; end if;
  if p_rating not in (-1, 1) then raise exception 'INVALID_RATING'; end if;
  v_other := case when rm.user_a = p_user_id then rm.user_b else rm.user_a end;
  insert into match_feedback (room_id, from_user, to_user, rating, tag)
  values (rm.id, p_user_id, v_other, p_rating, p_tag)
  on conflict (room_id, from_user) do nothing;
  if not found then raise exception 'FEEDBACK_ALREADY_GIVEN'; end if;
  update users set reputation_score = reputation_score + case when p_rating = 1 then 1 else -2 end
   where id = v_other;
end $$;

-- Block: also closes open rooms and cancels pending requests between the two users.
create or replace function block_user(p_user_id uuid, p_blocked uuid)
returns void
language plpgsql as $$
begin
  if p_user_id = p_blocked then raise exception 'CANNOT_BLOCK_SELF'; end if;
  if not exists (select 1 from users where id = p_blocked) then raise exception 'USER_NOT_FOUND'; end if;
  insert into user_blocks (blocker_id, blocked_id) values (p_user_id, p_blocked) on conflict do nothing;
  update match_rooms set status = 'closed', closed_at = now()
   where status = 'open' and ((user_a = p_user_id and user_b = p_blocked) or (user_a = p_blocked and user_b = p_user_id));
  update match_requests set status = 'cancelled', updated_at = now()
   where status = 'pending' and ((requester_id = p_user_id and responder_id = p_blocked)
                              or (requester_id = p_blocked and responder_id = p_user_id));
end $$;

-- ---------------------------------------------------------------------------
-- Reports on users, intents and match messages (articles use report_article from 0006).
-- Reporting a message freezes its room (history kept until review). Auto-suspension from matching:
-- any sexual_content report (pending review), or report_suspend_threshold distinct reporters in 30 days.
-- possible_minor → age_review (Section 12.4).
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
    update match_rooms set status = 'frozen' where id = v_room and status in ('open', 'completed', 'closed');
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
-- Jobs: expire old intents; purge messages of finished rooms after match_chat_retention_days,
-- unless the room is frozen or a report on one of its messages is still open.
-- ---------------------------------------------------------------------------
create or replace function expire_intents()
returns int
language sql as $$
  with x as (
    update physical_intents set status = 'expired', updated_at = now()
     where status = 'open' and expires_at <= now() and deleted_at is null
    returning 1)
  select count(*)::int from x;
$$;

create or replace function purge_match_messages()
returns int
language sql as $$
  with x as (
    delete from match_messages m
     using match_rooms r
     where m.room_id = r.id
       and r.status in ('completed', 'closed')
       and r.closed_at < now() - make_interval(days => setting_int('match_chat_retention_days', 90))
       and not exists (select 1 from reports rep join match_messages mm on mm.id::text = rep.target_id
                        where rep.target_type = 'match_message' and mm.room_id = r.id
                          and rep.status in ('open', 'reviewing'))
    returning 1)
  select count(*)::int from x;
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function matching_block_reason(uuid, boolean) from public, anon, authenticated;
    revoke execute on function assert_can_match(uuid, boolean) from public, anon, authenticated;
    revoke execute on function assert_can_post_intent(uuid) from public, anon, authenticated;
    revoke execute on function insert_intent(uuid, text, text, text, text, text, text, text, text[], boolean) from public, anon, authenticated;
    revoke execute on function find_matches(uuid, uuid, int) from public, anon, authenticated;
    revoke execute on function can_afford(uuid, text) from public, anon, authenticated;
    revoke execute on function create_match_request(uuid, uuid, uuid) from public, anon, authenticated;
    revoke execute on function accept_match_request(uuid, uuid) from public, anon, authenticated;
    revoke execute on function respond_match_request(uuid, uuid, text) from public, anon, authenticated;
    revoke execute on function finish_match_room(uuid, uuid, text) from public, anon, authenticated;
    revoke execute on function leave_match_feedback(uuid, uuid, smallint, text) from public, anon, authenticated;
    revoke execute on function block_user(uuid, uuid) from public, anon, authenticated;
    revoke execute on function report_target(uuid, text, text, text, text) from public, anon, authenticated;
    revoke execute on function expire_intents() from public, anon, authenticated;
    revoke execute on function purge_match_messages() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
