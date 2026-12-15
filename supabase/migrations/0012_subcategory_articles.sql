-- 0012: Admin "Sub categories" (category_topics) can be deactivated instead of removed, article counts per
-- sub category and view counts per article for the admin Articles tab. Idempotent.

-- A deactivated link stays (history, reviewer scope) but the feed, coverage and studio skip it.
alter table category_topics add column if not exists active boolean not null default true;

-- feed_candidates: as in 0006, but only active category links (ct.active).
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
    join category_topics ct on ct.category_id = uc.category_id and ct.active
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

-- admin_coverage: as in 0010, but only active category links.
create or replace function admin_coverage(p_language text)
returns jsonb
language sql stable as $$
  with bands as (select id, key, sort_order from age_groups where active),
  cats as (
    select c.id, c.key, c.labels, c.sort_order, count(t.topic_key) total
      from life_categories c
      join category_topics ct on ct.category_id = c.id and ct.active
      join taxonomy_topics t on t.topic_key = ct.topic_key and t.active
     where c.active and c.deleted_at is null
     group by c.id),
  cov as (
    select ct.category_id, a.age_group_id, count(distinct a.topic_key) covered
      from category_topics ct
      join articles_library a on a.topic_key = ct.topic_key and a.status = 'approved' and a.deleted_at is null
                             and a.language = p_language and a.lesson_index = 1
     where ct.active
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

-- Non-deleted articles per topic (all statuses), for the sub category list.
create or replace function admin_topic_article_counts(p_keys text[])
returns table (topic_key text, articles bigint)
language sql stable as $$
  select a.topic_key, count(*) from articles_library a
   where a.topic_key = any(p_keys) and a.deleted_at is null
   group by a.topic_key;
$$;

-- Views per article = how many users had it delivered to their feed (no per-view tracking is stored).
create or replace function admin_article_views(p_ids uuid[])
returns table (article_id uuid, views bigint)
language sql stable as $$
  select d.article_id, count(*) from user_delivered_articles d
   where d.article_id = any(p_ids)
   group by d.article_id;
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function admin_topic_article_counts(text[]) from public, anon, authenticated;
    revoke execute on function admin_article_views(uuid[]) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
