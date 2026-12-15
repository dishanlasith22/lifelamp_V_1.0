-- 0015: The feed uses the imported article titles (0013/0014) as the lesson plan of each topic. Idempotent.
-- Lesson N of a topic is written about title N of its sub category (file order), and a topic with planned
-- titles has exactly that many lessons (instead of max_lessons_per_topic).
-- DECISION: titles are copied into topic_lesson_titles (one row per topic + lesson) so the feed and the
-- generator read them with a primary-key lookup instead of joining 44,722 titles on every request.
-- DECISION: a topic shared by two sub categories with the same name uses the titles of the first one
-- (category order, then sub order).
-- Re-run after a new import: select sync_title_catalog(); select sync_topic_lesson_titles();

alter table taxonomy_topics add column if not exists planned_lessons int check (planned_lessons is null or planned_lessons > 0);

create table if not exists topic_lesson_titles (
  topic_key text not null references taxonomy_topics(topic_key) on delete cascade,
  lesson_index int not null check (lesson_index > 0),
  title text not null,
  article_title_id uuid references article_titles(id) on delete set null,
  primary key (topic_key, lesson_index)
);
alter table topic_lesson_titles enable row level security;

create or replace function sync_topic_lesson_titles()
returns jsonb language plpgsql as $$
declare v_rows int;
begin
  delete from topic_lesson_titles where true;
  insert into topic_lesson_titles (topic_key, lesson_index, title, article_title_id)
  select fs.topic_key, t.sort_order, t.title, t.id
    from (select distinct on (s.topic_key) s.topic_key, s.id
            from subcategories s join categories c on c.id = s.category_id
           where s.topic_key is not null
           order by s.topic_key, c.sort_order, s.sort_order) fs
    join article_titles t on t.subcategory_id = fs.id;
  get diagnostics v_rows = row_count;

  update taxonomy_topics tt set planned_lessons = p.n
    from (select topic_key, max(lesson_index) as n from topic_lesson_titles group by topic_key) p
   where p.topic_key = tt.topic_key and tt.planned_lessons is distinct from p.n;
  update taxonomy_topics tt set planned_lessons = null
   where tt.planned_lessons is not null
     and not exists (select 1 from topic_lesson_titles p where p.topic_key = tt.topic_key);

  return jsonb_build_object('lesson_titles', v_rows,
    'topics_with_plan', (select count(*) from taxonomy_topics where planned_lessons is not null));
end $$;

-- feed_candidates: as in 0012, but a topic with planned titles stops after its last planned lesson.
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
      -- A topic with planned titles has exactly that many lessons; others use the admin setting.
      and a.lesson_index <= coalesce((select tt.planned_lessons from taxonomy_topics tt where tt.topic_key = a.topic_key),
                                     setting_int('max_lessons_per_topic', 12))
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

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function sync_topic_lesson_titles() from public, anon, authenticated;
    revoke all on topic_lesson_titles from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on topic_lesson_titles to service_role;
    grant execute on function sync_topic_lesson_titles() to service_role;
    grant execute on function feed_candidates(uuid, date) to service_role;
  end if;
  if exists (select 1 from article_titles) then
    raise notice 'sync_topic_lesson_titles: %', sync_topic_lesson_titles();
  end if;
end $$;
