-- 0041: feed_ahead_plan (0030) made fast. With 44,000+ catalog titles it counted a topic's articles again for every
-- title and hit the database's 8 second limit, so the hourly "articles made ahead" job always failed.
-- Same plan as before; each topic is counted once. Safe to run more than once.

create or replace function feed_ahead_plan(p_buffer int, p_max int)
returns table (kind text, lang text, item_id uuid)
language sql stable as $$
  with skill_keys as (
    select jsonb_array_elements_text(
             coalesce((select s.value from app_settings s where s.key = 'feed_skill_categories'
                         and jsonb_typeof(s.value) = 'array'), '[]'::jsonb)) as k
  ),
  readers as (
    select id, preferred_language as lang from users where deleted_at is null and status = 'active'
  ),
  follows as (
    select r.id as user_id, r.lang, ct.topic_key
      from readers r
      join user_categories uc on uc.user_id = r.id and uc.removed_at is null and uc.status = 'active'
      join category_topics ct on ct.category_id = uc.category_id and ct.active
     where not exists (select 1 from user_topic_exclusions e
                        where e.user_id = r.id and e.category_id = uc.category_id and e.topic_key = ct.topic_key)
    union
    select r.id, r.lang, g.topic_key
      from readers r join user_growth_keys g on g.user_id = r.id and g.deleted_at is null and not g.muted
    union
    select r.id, r.lang, ct.topic_key
      from readers r
      cross join skill_keys sk
      join life_categories lc on lc.key = sk.k and lc.active and lc.deleted_at is null
      join category_topics ct on ct.category_id = lc.id and ct.active
  ),
  seen as (
    select d.user_id, a.topic_key, count(*)::int as n
      from user_delivered_articles d join articles_library a on a.id = d.article_id
     group by d.user_id, a.topic_key
  ),
  need as (   -- (topic, language): furthest reader + buffer
    select f.topic_key, f.lang, max(coalesce(s.n, 0)) + greatest(p_buffer, 0) as need
      from follows f left join seen s on s.user_id = f.user_id and s.topic_key = f.topic_key
     group by f.topic_key, f.lang
  ),
  topic_titles as materialized (   -- every catalog title of a topic (all sub categories that share it)
    select sc.topic_key, t.id as title_id, t.status as title_status, t.sort_order, a.id as article_id,
           a.status as article_status
      from subcategories sc
      join article_titles t on t.subcategory_id = sc.id
      left join articles a on a.title_id = t.id
     where sc.topic_key in (select topic_key from need)
  ),
  -- Counted once per topic (and language), not again for every title: that took longer than the 8 s limit.
  have_masters as materialized (
    select topic_key, count(*) as n from topic_titles
     where article_id is not null or title_status in ('queued', 'generating')
     group by topic_key
  ),
  have_translations as materialized (
    select tt.topic_key, at.lang_code, count(*) as n
      from article_translations at join topic_titles tt on tt.article_id = at.article_id
     group by tt.topic_key, at.lang_code
  ),
  masters_needed as (
    select n.topic_key, max(n.need) as need from need n group by n.topic_key
  ),
  gen as (
    select 'generate'::text as kind, 'en'::text as lang, x.title_id as item_id, x.sort_order, 0 as pri
      from (select tt.*, row_number() over (partition by tt.topic_key order by tt.sort_order, tt.title_id) as rn
              from topic_titles tt
             where tt.article_id is null and tt.title_status = 'pending') x
      join masters_needed m on m.topic_key = x.topic_key
      left join have_masters h on h.topic_key = x.topic_key
     where x.rn <= m.need - coalesce(h.n, 0)
  ),
  tr as (
    select 'translate'::text as kind, x.lang, x.article_id as item_id, x.sort_order, 1 as pri
      from (select n.lang, n.topic_key, n.need, tt.article_id, tt.sort_order,
                   row_number() over (partition by n.topic_key, n.lang order by tt.sort_order, tt.article_id) as rn
              from need n
              join topic_titles tt on tt.topic_key = n.topic_key and tt.article_status = 'published'
             where n.lang <> 'en'
               and exists (select 1 from languages l where l.code = n.lang and l.active)
               and not exists (select 1 from article_translations at
                                where at.article_id = tt.article_id and at.lang_code = n.lang)
               and not exists (select 1 from generation_job_items i join generation_jobs j on j.id = i.job_id
                                where i.article_id = tt.article_id and j.type = 'translate' and j.lang_code = n.lang
                                  and j.status in ('queued', 'running', 'paused')
                                  and i.status in ('pending', 'running'))) x
      left join have_translations h on h.topic_key = x.topic_key and h.lang_code = x.lang
     where x.rn <= x.need - coalesce(h.n, 0)
  )
  select kind, lang, item_id
    from (select * from gen union all select * from tr) p
   order by pri, sort_order, lang, item_id
   limit greatest(p_max, 0);
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function feed_ahead_plan(int, int) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function feed_ahead_plan(int, int) to service_role;
  end if;
end $$;
