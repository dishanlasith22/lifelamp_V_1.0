-- 0014: Make the imported title catalog (0013) the app's category catalog. Idempotent, safe to re-run.
--   categories (63)     → life_categories            (Admin → Catalog → Categories)
--   subcategories (1469) → taxonomy_topics + category_topics (Admin → Catalog → Sub categories)
-- Every old category except 'personal_growth' is removed (soft delete, like the admin "remove"), and
-- users' selections of removed categories are deleted, so they choose again from the new catalog.
-- DECISION: 'personal_growth' is kept: it is the always-on, free category that holds the weakness keys
-- detected in chat (Section 2A.3); removing it would break the chat → feed loop.
-- DECISION: a sub category whose key already exists in taxonomy_topics (e.g. road_safety) reuses that
-- topic, so its approved articles and users' growth keys stay linked. Two subs with the same name share
-- one topic (a topic can sit in several categories).
-- DECISION: new topics get chat_taggable = false. The companion chat prompt lists only chat_taggable
-- topics; sending 1,500 keys with every chat message would multiply the Gemini cost (Section 7: keep the
-- chat list under ~150 keys).
-- Feed type, discipline and icon are set per category below (health / mental_health / law / safety /
-- finance topics are sensitive, so their articles always go through admin review).

alter table taxonomy_topics add column if not exists chat_taggable boolean not null default true;
alter table categories add column if not exists life_category_id uuid references life_categories(id) on delete set null;
alter table subcategories add column if not exists topic_key text references taxonomy_topics(topic_key);

create or replace function title_catalog_slug(p text)
returns text language sql immutable as $$
  select trim(both '_' from left(trim(both '_' from
           regexp_replace(regexp_replace(lower(p), '[''’]', '', 'g'), '[^a-z0-9]+', '_', 'g')), 60));
$$;

create or replace function sync_title_catalog()
returns jsonb language plpgsql as $$
declare
  v_removed int;
  v_selections int;
  v_new_topics int;
  v_links int;
begin
  -- Per-category settings (code → feed type, discipline, icon, country sensitive).
  create temp table if not exists _cat_meta (code text primary key, feed_type text, discipline text,
                                             icon text, country_sensitive boolean) on commit drop;
  truncate _cat_meta;
  insert into _cat_meta values
    ('01','world','world','Telescope',false), ('02','world','world','Globe2',false),
    ('03','world','world','Globe2',false), ('04','world','world','Globe2',false),
    ('05','hobby','world','Leaf',false), ('06','hobby','world','Leaf',false),
    ('07','world','world','Leaf',false), ('08','world','world','Rocket',false),
    ('09','world','world','Cog',false), ('10','world','world','Sprout',false),
    ('11','world','mathematics','GraduationCap',false), ('12','world','health','HeartPulse',false),
    ('13','age_essential','health','Stethoscope',false), ('14','age_essential','health','Stethoscope',false),
    ('15','hobby','health','ChefHat',false), ('16','hobby','health','Dumbbell',false),
    ('17','hobby','skills','Dumbbell',false), ('18','age_essential','safety','ShieldPlus',false),
    ('19','weakness','mental_health','Brain',false), ('20','weakness','psychology','Sparkles',false),
    ('21','age_essential','psychology','Users',false), ('22','age_essential','health','Armchair',false),
    ('23','world','world','MessageSquareText',false), ('24','world','world','Sparkles',false),
    ('25','world','world','Sparkles',false), ('26','world','world','Globe2',false),
    ('27','world','world','Globe2',false), ('28','world','world','Telescope',false),
    ('29','hobby','world','MessageSquareText',false), ('30','world','world','Globe2',false),
    ('31','world','world','Users',false), ('32','hobby','skills','MessageSquareText',false),
    ('33','hobby','skills','Palette',false), ('34','hobby','skills','Palette',false),
    ('35','hobby','skills','Sparkles',false), ('36','tech','tech','MessageSquareText',false),
    ('37','world','skills','Cog',false), ('38','world','skills','Wrench',false),
    ('39','world','skills','Home',false), ('40','hobby','skills','Home',false),
    ('41','tech','tech','Cpu',false), ('42','tech','tech','Cpu',false),
    ('43','age_essential','skills','Car',false), ('44','world','world','Leaf',false),
    ('45','hobby','skills','Sprout',false), ('46','age_essential','skills','Briefcase',false),
    ('47','age_essential','economics','Briefcase',false), ('48','age_essential','finance','Wallet',false),
    ('49','age_essential','law','Scale',true), ('50','world','world','Globe2',false),
    ('51','age_essential','health','HeartPulse',false), ('52','age_essential','health','Baby',false),
    ('53','age_essential','safety','ShieldPlus',false), ('54','age_essential','health','HeartPulse',false),
    ('55','age_essential','psychology','Users',false), ('56','age_essential','psychology','GraduationCap',false),
    ('57','age_essential','psychology','HeartHandshake',false), ('58','age_essential','psychology','CalendarCheck',false),
    ('59','age_essential','health','Armchair',false), ('60','age_essential','health','HeartHandshake',false),
    ('61','age_essential','health','HeartPulse',false), ('62','age_essential','health','Stethoscope',false),
    ('63','age_essential','psychology','Users',false);

  -- 1. Categories → life_categories (matched by key; a removed row with the same key is revived).
  insert into life_categories (key, labels, icon, is_free_always, sort_order, active, deleted_at)
  select title_catalog_slug(c.name_en),
         jsonb_strip_nulls(jsonb_build_object('en', c.name_en, 'si', c.name_si)),
         coalesce(m.icon, 'Sparkles'), false, c.sort_order, true, null
    from categories c left join _cat_meta m on m.code = c.code
  on conflict (key) do update
    set labels = excluded.labels, icon = excluded.icon, sort_order = excluded.sort_order,
        is_free_always = false, active = true, deleted_at = null;

  update categories c set life_category_id = lc.id
    from life_categories lc
   where lc.key = title_catalog_slug(c.name_en) and c.life_category_id is distinct from lc.id;

  -- 2. Remove every other category (except personal_growth) and users' selections of them.
  with gone as (
    update life_categories lc set active = false, deleted_at = now()
     where lc.deleted_at is null and lc.key <> 'personal_growth'
       and not exists (select 1 from categories c where c.life_category_id = lc.id)
    returning lc.id
  )
  select count(*) into v_removed from gone;

  with dropped as (
    delete from user_categories uc
     using life_categories lc
     where lc.id = uc.category_id and lc.deleted_at is not null
    returning 1
  )
  select count(*) into v_selections from dropped;

  -- 3. Sub categories → taxonomy topics (existing keys are reused and left unchanged).
  with ins as (
    insert into taxonomy_topics (topic_key, feed_type, discipline, sensitive, country_sensitive, labels,
                                 chat_taggable, active)
    select distinct on (title_catalog_slug(s.name_en))
           title_catalog_slug(s.name_en), m.feed_type, m.discipline,
           m.discipline in ('health','mental_health','law','safety','finance'), m.country_sensitive,
           jsonb_strip_nulls(jsonb_build_object('en', s.name_en, 'si', s.name_si)), false, true
      from subcategories s
      join categories c on c.id = s.category_id
      join _cat_meta m on m.code = c.code
     order by title_catalog_slug(s.name_en), c.sort_order, s.sort_order
    on conflict (topic_key) do nothing
    returning 1
  )
  select count(*) into v_new_topics from ins;

  update subcategories s set topic_key = title_catalog_slug(s.name_en)
   where s.topic_key is distinct from title_catalog_slug(s.name_en);

  -- 4. Links (Admin "Sub categories"), in file order. Links no longer in the file are deactivated.
  insert into category_topics (category_id, topic_key, sort_order, active)
  select c.life_category_id, s.topic_key, s.sort_order, true
    from subcategories s join categories c on c.id = s.category_id
   where c.life_category_id is not null
  on conflict (category_id, topic_key) do update set sort_order = excluded.sort_order, active = true;
  get diagnostics v_links = row_count;

  update category_topics ct set active = false
   where ct.active
     and ct.category_id in (select life_category_id from categories where life_category_id is not null)
     and not exists (select 1 from subcategories s join categories c on c.id = s.category_id
                      where c.life_category_id = ct.category_id and s.topic_key = ct.topic_key);

  -- 5. Life-stage categories are recommended to the age bands they are about.
  delete from category_audience_rules r
   using categories c
   where r.category_id = c.life_category_id and c.code in ('22','56','58','59') and r.mode = 'recommended';
  insert into category_audience_rules (category_id, age_group_id, mode, priority)
  select c.life_category_id, ag.id, 'recommended', 0
    from categories c
    join (values ('56', 18, 25), ('58', 35, 55), ('22', 60, 150), ('59', 60, 150)) v(code, lo, hi)
      on v.code = c.code
    join age_groups ag on ag.active
     and int4range(ag.min_age, coalesce(ag.max_age, 150), '[]') && int4range(v.lo, v.hi, '[]')
   where c.life_category_id is not null;

  return jsonb_build_object(
    'categories', (select count(*) from life_categories where deleted_at is null and active),
    'sub_categories', (select count(*) from category_topics ct
                         join categories c on c.life_category_id = ct.category_id where ct.active),
    'removed_old_categories', v_removed,
    'removed_user_selections', v_selections,
    'new_topics', v_new_topics,
    'links_written', v_links);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function sync_title_catalog() from public, anon, authenticated;
    revoke execute on function title_catalog_slug(text) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function sync_title_catalog() to service_role;
    grant execute on function title_catalog_slug(text) to service_role;
  end if;
  -- Runs only where the catalog has been imported (an empty database, e.g. the test DB, is left alone).
  if exists (select 1 from categories) then
    raise notice 'sync_title_catalog: %', sync_title_catalog();
  end if;
end $$;
