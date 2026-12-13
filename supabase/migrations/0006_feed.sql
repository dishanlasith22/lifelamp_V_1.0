-- 0006: Knowledge feed (Objective 1) — candidate selection, delivery + drip, generation locks,
-- quiz/action progress with dimension points, and article error reports.
-- Idempotent (create or replace).

-- Max lessons generated per topic (progressive drip stops here).
-- DECISION: a hard cap keeps content cost bounded; admins can raise it via app_settings.
insert into app_settings (key, value) values ('max_lessons_per_topic', '12') on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- feed_candidates(user, local day)
-- Ordered list of (topic, lesson) the user should get next, each with:
--   article_id   approved, matching, not-yet-delivered article in the user's language (cache hit)
--   master_id    approved article for the same key in another language (translate instead of generate)
--   existing_status  status of the row at the generation cache key in the user's language, if any
--                (draft/rejected/approved): never generate a second time for the same key
-- Order: due growth keys first (weakness before interest/goal), then a round-robin across the
-- user's active categories (rank inside each category first, feed-type priority as tiebreak:
-- age_essential → weakness → hobby → tech/world). One card per topic per day.
-- ---------------------------------------------------------------------------
create or replace function feed_candidates(p_user_id uuid, p_day date)
returns table (
  topic_key text,
  lesson_index int,
  source text,
  category_id uuid,
  feed_type text,
  discipline text,
  sensitive boolean,
  gen_country text,
  gen_situation text,
  article_id uuid,
  master_id uuid,
  existing_status text
)
language sql stable as $$
  with u as (
    select us.id, us.age_group_id, coalesce(us.life_situation, 'any') as life_situation,
           coalesce(us.country::text, 'GLOBAL') as country, us.preferred_language as language,
           ag.min_age as band_min
    from users us
    join age_groups ag on ag.id = us.age_group_id and ag.active
    where us.id = p_user_id and us.deleted_at is null
  ),
  delivered as (
    select a.topic_key, d.delivered_on
    from user_delivered_articles d
    join articles_library a on a.id = d.article_id
    where d.user_id = p_user_id
  ),
  done as (select dl.topic_key, count(*)::int as n from delivered dl group by dl.topic_key),
  today as (select distinct dl.topic_key from delivered dl where dl.delivered_on = p_day),
  growth as (
    select g.topic_key,
           greatest(g.next_lesson_index, coalesce(dn.n, 0) + 1) as lesson_index,
           'growth'::text as source,
           null::uuid as category_id,
           case when g.signal = 'weakness' then 0 else 1 end as priority,
           0::bigint as rr
    from user_growth_keys g
    join taxonomy_topics t on t.topic_key = g.topic_key and t.active
    cross join u
    left join done dn on dn.topic_key = g.topic_key
    where g.user_id = p_user_id and g.deleted_at is null and not g.muted
      and g.next_drip_at <= now() and t.min_age <= u.band_min
  ),
  cat_topics as (
    select ct.topic_key, ct.category_id, ct.sort_order, t.feed_type, coalesce(dn.n, 0) as n
    from user_categories uc
    join life_categories lc on lc.id = uc.category_id and lc.active and lc.deleted_at is null
    join category_topics ct on ct.category_id = uc.category_id
    join taxonomy_topics t on t.topic_key = ct.topic_key and t.active
    cross join u
    left join done dn on dn.topic_key = ct.topic_key
    where uc.user_id = p_user_id and uc.removed_at is null and uc.status = 'active'
      and t.min_age <= u.band_min
  ),
  cats as (
    select r.topic_key, r.n + 1 as lesson_index, 'category'::text as source, r.category_id,
           case r.feed_type when 'age_essential' then 2 when 'weakness' then 3 when 'hobby' then 4 else 5 end as priority,
           r.rr
    from (
      select c.*, row_number() over (partition by c.category_id order by c.n, c.sort_order, c.topic_key) as rr
      from cat_topics c
    ) r
    where r.rr <= 3
  ),
  merged as (
    select distinct on (a.topic_key) a.*
    from (select * from growth union all select * from cats) a
    where a.topic_key not in (select td.topic_key from today td)
      and a.lesson_index <= setting_int('max_lessons_per_topic', 12)
    order by a.topic_key, a.rr, a.priority
  )
  select m.topic_key, m.lesson_index, m.source, m.category_id, t.feed_type, t.discipline, t.sensitive,
         case when t.country_sensitive then u.country else 'GLOBAL' end,
         case when t.situation_sensitive then u.life_situation else 'any' end,
         hit.id, mst.id, ex.status
  from merged m
  join taxonomy_topics t on t.topic_key = m.topic_key
  cross join u
  left join lateral (
    select al.id from articles_library al
    where al.topic_key = m.topic_key and al.lesson_index = m.lesson_index
      and al.status = 'approved' and al.deleted_at is null
      and al.age_group_id = u.age_group_id and al.language = u.language
      and al.life_situation in (u.life_situation, 'any')
      and (al.country = u.country or (al.country = 'GLOBAL' and not t.country_sensitive))
      and not exists (select 1 from user_delivered_articles x where x.user_id = p_user_id and x.article_id = al.id)
    order by (al.life_situation = u.life_situation) desc, (al.country = u.country) desc
    limit 1
  ) hit on true
  left join lateral (
    select al.id from articles_library al
    where al.topic_key = m.topic_key and al.lesson_index = m.lesson_index
      and al.status = 'approved' and al.deleted_at is null
      and al.age_group_id = u.age_group_id and al.language <> u.language
      and al.life_situation = case when t.situation_sensitive then u.life_situation else 'any' end
      and al.country = case when t.country_sensitive then u.country else 'GLOBAL' end
    order by (al.translated_from_id is null) desc, (al.language = 'en') desc
    limit 1
  ) mst on true
  left join lateral (
    select al.status from articles_library al
    where al.topic_key = m.topic_key and al.lesson_index = m.lesson_index and al.deleted_at is null
      and al.age_group_id = u.age_group_id and al.language = u.language
      and al.life_situation = case when t.situation_sensitive then u.life_situation else 'any' end
      and al.country = case when t.country_sensitive then u.country else 'GLOBAL' end
    limit 1
  ) ex on true
  order by (m.source = 'growth') desc, m.rr, m.priority, m.topic_key;
$$;

-- ---------------------------------------------------------------------------
-- deliver_feed_articles: record delivery (idempotent) and advance the drip of matching growth keys.
-- ---------------------------------------------------------------------------
create or replace function deliver_feed_articles(p_user_id uuid, p_article_ids uuid[], p_day date)
returns int
language plpgsql as $$
declare
  n int;
  drip int := setting_int('weakness_drip_days', 2);
begin
  insert into user_delivered_articles (user_id, article_id, delivered_on)
  select p_user_id, a, p_day from unnest(p_article_ids) a
  on conflict do nothing;
  get diagnostics n = row_count;

  update user_growth_keys g
     set next_lesson_index = greatest(g.next_lesson_index, al.lesson_index + 1),
         next_drip_at = now() + make_interval(days => drip)
    from articles_library al
   where al.id = any(p_article_ids)
     and g.user_id = p_user_id and g.topic_key = al.topic_key and g.deleted_at is null;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Generation lock: only one Gemini generation per cache key at a time. Stale locks (> 2 min) expire.
-- ---------------------------------------------------------------------------
create or replace function try_generation_lock(p_key text)
returns boolean
language plpgsql as $$
declare
  ok boolean;
begin
  delete from article_generation_locks where locked_at < now() - interval '2 minutes';
  insert into article_generation_locks (cache_key) values (p_key)
  on conflict do nothing
  returning true into ok;
  return coalesce(ok, false);
end $$;

create or replace function release_generation_lock(p_key text)
returns void
language sql as $$
  delete from article_generation_locks where cache_key = p_key;
$$;

-- ---------------------------------------------------------------------------
-- record_article_progress: quiz score / action done. Only for delivered articles.
-- Dimension points are awarded once per article: +1 first quiz completion, +2 first action done,
-- added to every dimension the article develops (dimension_tags). Feeds Objective 4.
-- ---------------------------------------------------------------------------
create or replace function record_article_progress(p_user_id uuid, p_article_id uuid, p_quiz_score int, p_action_done boolean)
returns jsonb
language plpgsql as $$
declare
  prev_quiz int;
  prev_action boolean;
  had_row boolean;
  award int := 0;
  tags text[];
begin
  if not exists (select 1 from user_delivered_articles d where d.user_id = p_user_id and d.article_id = p_article_id) then
    raise exception 'NOT_DELIVERED' using errcode = 'P0001';
  end if;

  select p.quiz_score, p.action_done into prev_quiz, prev_action
    from user_article_progress p
   where p.user_id = p_user_id and p.article_id = p_article_id
   for update;
  had_row := found;

  if p_quiz_score is not null and (not had_row or prev_quiz is null) then award := award + 1; end if;
  if coalesce(p_action_done, false) and (not had_row or not coalesce(prev_action, false)) then award := award + 2; end if;

  insert into user_article_progress as p (user_id, article_id, quiz_score, action_done, completed_at)
  values (p_user_id, p_article_id, p_quiz_score, coalesce(p_action_done, false), now())
  on conflict (user_id, article_id) do update
    set quiz_score = coalesce(excluded.quiz_score, p.quiz_score),
        action_done = p.action_done or excluded.action_done,
        completed_at = now();

  if award > 0 then
    select al.dimension_tags into tags from articles_library al where al.id = p_article_id;
    insert into user_dimension_scores as s (user_id, dimension_key, points)
    select p_user_id, d.key, award from dimensions d where d.key = any(coalesce(tags, '{}'))
    on conflict (user_id, dimension_key) do update set points = s.points + excluded.points, updated_at = now();
  end if;

  return jsonb_build_object('points_awarded', award);
end $$;

-- ---------------------------------------------------------------------------
-- report_article: one report per user per article. Enough distinct open reports send the article
-- back to the review queue (status → draft): 1 for sensitive topics/disciplines,
-- report_suspend_threshold (default 3) otherwise.
-- DECISION: not 1 for everything, so a single bad-faith report can't hide good content for all.
-- ---------------------------------------------------------------------------
create or replace function report_article(p_user_id uuid, p_article_id uuid, p_reason text, p_details text)
returns jsonb
language plpgsql as $$
declare
  n int;
  sens boolean;
  threshold int;
  moved boolean := false;
begin
  insert into reports (reporter_id, target_type, target_id, reason, details)
  values (p_user_id, 'article', p_article_id::text, p_reason, left(p_details, 500))
  on conflict (reporter_id, target_type, target_id) do nothing;

  select count(distinct r.reporter_id)::int into n from reports r
   where r.target_type = 'article' and r.target_id = p_article_id::text and r.status in ('open', 'reviewing');

  select (t.sensitive or al.discipline in ('health', 'mental_health', 'law', 'safety', 'finance')) into sens
    from articles_library al join taxonomy_topics t on t.topic_key = al.topic_key
   where al.id = p_article_id;

  threshold := case when coalesce(sens, false) then 1 else setting_int('report_suspend_threshold', 3) end;
  if n >= threshold then
    update articles_library set status = 'draft', reviewed_by = null, reviewed_at = null
     where id = p_article_id and status = 'approved';
    moved := found;
  end if;
  return jsonb_build_object('reports', n, 'back_to_review', moved);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function feed_candidates(uuid, date) from public, anon, authenticated;
    revoke execute on function deliver_feed_articles(uuid, uuid[], date) from public, anon, authenticated;
    revoke execute on function try_generation_lock(text) from public, anon, authenticated;
    revoke execute on function release_generation_lock(text) from public, anon, authenticated;
    revoke execute on function record_article_progress(uuid, uuid, int, boolean) from public, anon, authenticated;
    revoke execute on function report_article(uuid, uuid, text, text) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
