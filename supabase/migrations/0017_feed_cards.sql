-- 0017: social-style feed cards.
--   * category pictures (life_categories.image_url, public bucket category-images)
--   * article photos from Pexels / Unsplash (hotlinked URLs + photographer credit, never copied)
--   * sub category choices per user category (all ticked by default: only un-ticked ones are stored)
--   * "show again in a week / a month" (W / M) per delivered article
-- Re-runnable.

alter table life_categories add column if not exists image_url text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'life_categories_image_url_https') then
    alter table life_categories add constraint life_categories_image_url_https
      check (image_url is null or image_url ~ '^https://');
  end if;
end $$;

-- Category pictures are not personal data: a public bucket (served straight from Supabase's CDN).
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('category-images', 'category-images', true)
    on conflict (id) do update set public = true;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Article photos. Stored per master article (translations use their master's photos).
-- DECISION: only Pexels / Unsplash image CDN URLs are accepted (hotlinking is what both APIs ask for,
-- and it keeps arbitrary URLs out of the feed). Credit (photographer + provider) is shown on every card.
-- ---------------------------------------------------------------------------
create table if not exists article_photos (
  article_id uuid not null references articles_library(id) on delete cascade,
  position smallint not null check (position between 1 and 4),
  provider text not null check (provider in ('pexels', 'unsplash')),
  provider_photo_id text not null,
  url text not null check (url ~ '^https://images\.(pexels|unsplash)\.com/'),
  width int,
  height int,
  alt text check (char_length(alt) <= 300),
  photographer text not null check (char_length(photographer) <= 120),
  photographer_url text check (photographer_url is null or photographer_url ~ '^https://(www\.)?(pexels|unsplash)\.com/'),
  source_url text check (source_url is null or source_url ~ '^https://(www\.)?(pexels|unsplash)\.com/'),
  query text,
  created_at timestamptz default now(),
  primary key (article_id, position)
);

-- One row per master article that was searched: done / none found / error (retried later).
create table if not exists article_photo_state (
  article_id uuid primary key references articles_library(id) on delete cascade,
  status text not null check (status in ('done', 'none', 'error')),
  attempts int not null default 1,
  tried_at timestamptz not null default now(),
  error text
);

-- ---------------------------------------------------------------------------
-- Sub category choices. DECISION (admin): every sub category of an added category is ticked by default,
-- so only the un-ticked ones are stored; sub categories added later are ticked automatically.
-- Choices are kept when a category is removed and apply again if it is added back.
-- ---------------------------------------------------------------------------
create table if not exists user_topic_exclusions (
  user_id uuid not null references users(id) on delete cascade,
  category_id uuid not null references life_categories(id) on delete cascade,
  topic_key text not null references taxonomy_topics(topic_key) on delete cascade,
  created_at timestamptz default now(),
  primary key (user_id, category_id, topic_key)
);

-- ---------------------------------------------------------------------------
-- W / M: show a delivered article again every week / month while switched on.
-- DECISION (admin): repeats are shown in addition to daily_feed_limit.
-- next_on / shown_on are dates in the user's timezone (same "day" as the feed).
-- ---------------------------------------------------------------------------
create table if not exists user_article_repeats (
  user_id uuid not null references users(id) on delete cascade,
  article_id uuid not null references articles_library(id) on delete cascade,
  every text not null check (every in ('week', 'month')),
  next_on date not null,
  shown_on date,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  primary key (user_id, article_id)
);
create index if not exists user_article_repeats_due on user_article_repeats (user_id, next_on);

insert into app_settings (key, value) values ('article_photos_per_article', '3') on conflict (key) do nothing;
insert into app_settings (key, value) values ('photo_autofill', 'true') on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- set_user_topic_selection: replace the un-ticked sub categories of one of the user's categories.
-- At least one active sub category must stay ticked.
-- ---------------------------------------------------------------------------
create or replace function set_user_topic_selection(p_user_id uuid, p_category_id uuid, p_excluded text[])
returns int
language plpgsql as $$
declare
  ex text[];
  ticked int;
begin
  if not exists (select 1 from user_categories uc
                  where uc.user_id = p_user_id and uc.category_id = p_category_id and uc.removed_at is null) then
    raise exception 'CATEGORY_NOT_ADDED' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct ct.topic_key), '{}') into ex
    from category_topics ct
   where ct.category_id = p_category_id and ct.topic_key = any(coalesce(p_excluded, '{}'));
  select count(*)::int into ticked
    from category_topics ct join taxonomy_topics t on t.topic_key = ct.topic_key and t.active
   where ct.category_id = p_category_id and ct.active and not (ct.topic_key = any(ex));
  if ticked = 0 then
    raise exception 'SUBCATEGORY_MIN_ONE' using errcode = 'P0001';
  end if;
  delete from user_topic_exclusions e
   where e.user_id = p_user_id and e.category_id = p_category_id and not (e.topic_key = any(ex));
  insert into user_topic_exclusions (user_id, category_id, topic_key)
  select p_user_id, p_category_id, k from unnest(ex) k
  on conflict do nothing;
  return ticked;
end $$;

-- ---------------------------------------------------------------------------
-- set_article_repeat: W ('week') / M ('month') / off (null) for an article the user has received.
-- ---------------------------------------------------------------------------
create or replace function set_article_repeat(p_user_id uuid, p_article_id uuid, p_every text, p_day date)
returns date
language plpgsql as $$
declare
  nxt date;
begin
  if not exists (select 1 from user_delivered_articles d where d.user_id = p_user_id and d.article_id = p_article_id) then
    raise exception 'NOT_DELIVERED' using errcode = 'P0001';
  end if;
  if p_every is null then
    delete from user_article_repeats where user_id = p_user_id and article_id = p_article_id;
    return null;
  end if;
  if p_every not in ('week', 'month') then
    raise exception 'BAD_REPEAT' using errcode = 'P0001';
  end if;
  nxt := case when p_every = 'week' then p_day + 7 else (p_day + interval '1 month')::date end;
  insert into user_article_repeats as r (user_id, article_id, every, next_on)
  values (p_user_id, p_article_id, p_every, nxt)
  on conflict (user_id, article_id) do update set every = excluded.every, next_on = excluded.next_on, updated_at = now();
  return nxt;
end $$;

-- ---------------------------------------------------------------------------
-- take_repeat_articles: today's repeats. Due ones are marked shown today (stable for the rest of the day)
-- and moved to their next date. Only approved, non-deleted articles come back.
-- ---------------------------------------------------------------------------
create or replace function take_repeat_articles(p_user_id uuid, p_day date)
returns table (article_id uuid, every text)
language plpgsql as $$
begin
  update user_article_repeats r
     set shown_on = p_day,
         next_on = case when r.every = 'week' then p_day + 7 else (p_day + interval '1 month')::date end,
         updated_at = now()
   where r.user_id = p_user_id and r.next_on <= p_day and r.shown_on is distinct from p_day
     and exists (select 1 from articles_library a where a.id = r.article_id and a.status = 'approved'
                  and a.deleted_at is null);
  return query
    select r.article_id, r.every from user_article_repeats r
     where r.user_id = p_user_id and r.shown_on = p_day
     order by r.updated_at;
end $$;

-- ---------------------------------------------------------------------------
-- feed_card_categories: the main category shown as a card's "profile picture". The user's own category
-- that holds the topic first, then the catalog order.
-- ---------------------------------------------------------------------------
create or replace function feed_card_categories(p_user_id uuid, p_topic_keys text[])
returns table (topic_key text, category_id uuid, key text, labels jsonb, icon text, image_url text)
language sql stable as $$
  select distinct on (ct.topic_key) ct.topic_key, lc.id, lc.key, lc.labels, lc.icon, lc.image_url
    from category_topics ct
    join life_categories lc on lc.id = ct.category_id and lc.active and lc.deleted_at is null
    left join user_categories uc on uc.category_id = lc.id and uc.user_id = p_user_id and uc.removed_at is null
   where ct.topic_key = any(p_topic_keys)
   order by ct.topic_key, (uc.category_id is not null) desc, ct.active desc, lc.sort_order, lc.key;
$$;

-- ---------------------------------------------------------------------------
-- photo_fill_queue: master articles that still need photos. Articles already in someone's feed first.
-- 'none' (nothing found) is retried after 30 days, 'error' after 1 hour (at most 5 attempts).
-- ---------------------------------------------------------------------------
create or replace function photo_fill_queue(p_limit int)
returns table (article_id uuid)
language sql stable as $$
  select a.id
    from articles_library a
    left join article_photo_state s on s.article_id = a.id
   where a.translated_from_id is null and a.deleted_at is null and a.status in ('approved', 'draft')
     and (s.article_id is null
          or (s.status = 'error' and s.attempts < 5 and s.tried_at < now() - interval '1 hour')
          or (s.status = 'none' and s.tried_at < now() - interval '30 days'))
   order by (a.status = 'approved') desc,
            exists (select 1 from user_delivered_articles d where d.article_id = a.id) desc,
            a.created_at desc
   limit greatest(1, least(p_limit, 50));
$$;

-- On account deletion (users.deleted_at set), drop the user's choices and repeats too.
create or replace function drop_feed_choices_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from user_topic_exclusions where user_id = new.id;
    delete from user_article_repeats where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_feed_choices on users;
create trigger trg_users_drop_feed_choices after update of deleted_at on users
  for each row execute function drop_feed_choices_on_delete();

-- ---------------------------------------------------------------------------
-- Feed: as in 0016, plus un-ticked sub categories of a category are skipped (growth keys are not affected).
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
    join category_topics ct on ct.category_id = uc.category_id and ct.active
    join taxonomy_topics t on t.topic_key = ct.topic_key and t.active
    cross join u
    left join done dn on dn.topic_key = ct.topic_key
    where uc.user_id = p_user_id and uc.removed_at is null and uc.status = 'active'
      and t.min_age <= u.band_min
      and not exists (select 1 from user_topic_exclusions e
                       where e.user_id = p_user_id and e.category_id = uc.category_id and e.topic_key = ct.topic_key)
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
      and al.status = 'approved' and al.deleted_at is null and al.language = u.language
      and (
        (al.age_group_id = u.age_group_id
          and al.life_situation in (u.life_situation, 'any')
          and (al.country = u.country or (al.country = 'GLOBAL' and not t.country_sensitive)))
        or (al.age_group_id is null and al.country = 'GLOBAL'))
      and not exists (select 1 from user_delivered_articles x where x.user_id = p_user_id and x.article_id = al.id)
    order by (al.age_group_id is not null) desc, (al.life_situation = u.life_situation) desc,
             (al.country = u.country) desc
    limit 1
  ) hit on true
  left join lateral (
    select al.id from articles_library al
    where al.topic_key = m.topic_key and al.lesson_index = m.lesson_index
      and al.status = 'approved' and al.deleted_at is null and al.language <> u.language
      and (
        (al.age_group_id = u.age_group_id
          and al.life_situation = case when t.situation_sensitive then u.life_situation else 'any' end
          and al.country = case when t.country_sensitive then u.country else 'GLOBAL' end)
        or (al.age_group_id is null and al.country = 'GLOBAL'))
    order by (al.age_group_id is not null) desc, (al.translated_from_id is null) desc, (al.language = 'en') desc
    limit 1
  ) mst on true
  left join lateral (
    select al.status from articles_library al
    where al.topic_key = m.topic_key and al.lesson_index = m.lesson_index and al.deleted_at is null
      and al.language = u.language
      and (
        (al.age_group_id = u.age_group_id
          and al.life_situation = case when t.situation_sensitive then u.life_situation else 'any' end
          and al.country = case when t.country_sensitive then u.country else 'GLOBAL' end)
        or (al.age_group_id is null and al.country = 'GLOBAL'))
    limit 1
  ) ex on true
  order by (m.source = 'growth') desc, m.rr, m.priority, m.topic_key;
$$;

-- ---------------------------------------------------------------------------
-- RLS on (service role only; the API does every read and write).
-- ---------------------------------------------------------------------------
alter table article_photos enable row level security;
alter table article_photo_state enable row level security;
alter table user_topic_exclusions enable row level security;
alter table user_article_repeats enable row level security;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on article_photos, article_photo_state, user_topic_exclusions, user_article_repeats
      from anon, authenticated;
    revoke execute on function set_user_topic_selection(uuid, uuid, text[]), set_article_repeat(uuid, uuid, text, date),
      take_repeat_articles(uuid, date), feed_card_categories(uuid, text[]), photo_fill_queue(int)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on article_photos, article_photo_state, user_topic_exclusions, user_article_repeats
      to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
