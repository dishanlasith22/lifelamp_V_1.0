-- 0016: Content studio v2 — one English article per catalog title, translations per language, and
-- title-based generation / translation jobs that can be paused, resumed and retried. Idempotent; adds only.
--
-- DECISION: catalog articles live in `articles` (one per article_titles row, English) and
-- `article_translations` (one per article + language). They are NOT per age band: every adult gets the same
-- article for a title (decided Dec 2026; with 8 bands it would be ~358,000 articles instead of 44,722).
-- DECISION: the feed, delivery, progress, reports and the review queue all work on articles_library. Rather
-- than rewrite them, every catalog article / translation is MIRRORED into articles_library with the SAME id,
-- age_group_id = null ("all bands"), country GLOBAL, situation 'any', and lesson_index = the title's position
-- in its topic's lesson plan (topic_lesson_titles). Triggers keep both sides in step in both directions
-- (review queue approve / edit / report → articles; studio writes → mirror). Each sync only writes when a
-- value differs, so the two triggers stop after one round.

-- ---------------------------------------------------------------------------
-- Catalog columns used by the article-plans JSON files (category-XX.json).
-- ---------------------------------------------------------------------------
alter table categories add column if not exists slug text;
alter table subcategories add column if not exists slug text;
alter table subcategories add column if not exists description text;
alter table subcategories add column if not exists sensitive boolean not null default false;

alter table article_titles add column if not exists key text;      -- '1.1-001'
alter table article_titles add column if not exists format text;   -- profile, facts-list, myth-vs-fact, ...
alter table article_titles add column if not exists angle text;
alter table article_titles add column if not exists status text not null default 'pending';
alter table article_titles add column if not exists article_id uuid;
alter table article_titles add column if not exists error text;
alter table article_titles drop constraint if exists article_titles_status_check;
alter table article_titles add constraint article_titles_status_check
  check (status in ('pending','queued','generating','done','failed'));
create unique index if not exists article_titles_key on article_titles (key) where key is not null;
create index if not exists article_titles_sub_status on article_titles (subcategory_id, status, sort_order);

-- ---------------------------------------------------------------------------
-- Jobs: the 0011 table gains a type. Legacy (topic × band) jobs keep working with type 'legacy'.
-- ---------------------------------------------------------------------------
alter table generation_jobs add column if not exists type text not null default 'legacy';
alter table generation_jobs drop constraint if exists generation_jobs_type_check;
alter table generation_jobs add constraint generation_jobs_type_check check (type in ('legacy','generate','translate'));
alter table generation_jobs drop constraint if exists generation_jobs_status_check;
alter table generation_jobs add constraint generation_jobs_status_check
  check (status in ('queued','running','paused','completed','done','cancelled','failed'));
alter table generation_jobs alter column params set default '{}'::jsonb;
alter table generation_jobs add column if not exists lang_code text references languages(code);
alter table generation_jobs add column if not exists model text;
alter table generation_jobs add column if not exists concurrency int not null default 5;
alter table generation_jobs drop constraint if exists generation_jobs_concurrency_check;
alter table generation_jobs add constraint generation_jobs_concurrency_check check (concurrency between 1 and 10);
alter table generation_jobs add column if not exists words_min int;
alter table generation_jobs add column if not exists words_max int;
alter table generation_jobs add column if not exists input_tokens bigint not null default 0;
alter table generation_jobs add column if not exists output_tokens bigint not null default 0;
alter table generation_jobs add column if not exists run_started_at timestamptz;  -- for the ETA
alter table generation_jobs add column if not exists run_base_done int not null default 0;
alter table generation_jobs add column if not exists paused_reason text;
create index if not exists generation_jobs_type_created on generation_jobs (type, created_at desc);

-- ---------------------------------------------------------------------------
-- Articles (English, one per title) and translations.
-- ---------------------------------------------------------------------------
create table if not exists articles (
  id uuid primary key default gen_random_uuid(),
  title_id uuid not null unique references article_titles(id) on delete restrict,  -- never twice per title
  category_id uuid not null references categories(id) on delete restrict,
  subcategory_id uuid not null references subcategories(id) on delete restrict,
  slug text not null unique,
  title text not null,
  summary text not null,
  body_md text not null,
  tags text[] not null default '{}',
  format text,
  theory_name text not null,
  discipline text not null,
  source_refs jsonb not null,
  confidence text not null check (confidence in ('high','medium')),
  quiz jsonb,
  action_step text,
  dimension_tags text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','published','rejected','archived')),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  model text,
  prompt_version text,
  input_tokens int,
  output_tokens int,
  cost_usd numeric(12,6),
  generation_job_id uuid references generation_jobs(id) on delete set null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists articles_sub_status on articles (subcategory_id, status);
create index if not exists articles_category on articles (category_id);

alter table article_titles drop constraint if exists article_titles_article_fk;
alter table article_titles add constraint article_titles_article_fk
  foreign key (article_id) references articles(id) on delete set null;

create table if not exists article_translations (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references articles(id) on delete cascade,
  lang_code text not null references languages(code) check (lang_code <> 'en'),
  title text not null,
  summary text not null,
  body_md text not null,
  quiz jsonb,
  action_step text,
  status text not null default 'draft' check (status in ('draft','published','rejected','archived')),
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  machine_translated boolean not null default true,
  model text,
  prompt_version text,
  input_tokens int,
  output_tokens int,
  cost_usd numeric(12,6),
  generation_job_id uuid references generation_jobs(id) on delete set null,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (article_id, lang_code)
);
create index if not exists article_translations_lang on article_translations (lang_code, status);

create table if not exists generation_job_items (
  id bigserial primary key,
  job_id uuid not null references generation_jobs(id) on delete cascade,
  position int not null,
  title_id uuid references article_titles(id) on delete cascade,     -- generate jobs
  article_id uuid references articles(id) on delete cascade,         -- translate jobs
  status text not null default 'pending'
    check (status in ('pending','running','done','skipped','failed','cancelled')),
  attempts int not null default 0,
  error text,
  result_id uuid,                                                     -- article or translation saved
  input_tokens int,
  output_tokens int,
  cost_usd numeric(12,6),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  check ((title_id is not null) <> (article_id is not null))
);
create unique index if not exists generation_job_items_title on generation_job_items (job_id, title_id) where title_id is not null;
create unique index if not exists generation_job_items_article on generation_job_items (job_id, article_id) where article_id is not null;
create index if not exists generation_job_items_job_status on generation_job_items (job_id, status, position);

do $$
declare t text;
begin
  foreach t in array array['articles','article_translations','generation_job_items'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop trigger if exists trg_%s_updated_at on %I', t, t);
    execute format('create trigger trg_%s_updated_at before update on %I
                    for each row execute function set_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Mirror into articles_library (see the DECISION at the top).
-- ---------------------------------------------------------------------------
alter table articles_library alter column age_group_id drop not null;
alter table articles_library add column if not exists catalog_mirror boolean not null default false;
alter table articles_library drop constraint if exists articles_library_band_or_catalog;
alter table articles_library add constraint articles_library_band_or_catalog
  check (age_group_id is not null or catalog_mirror);
-- Null bands are distinct in the main cache index, so catalog mirrors get their own one.
create unique index if not exists articles_cache_key_catalog
  on articles_library (topic_key, life_situation, country, language, lesson_index)
  where deleted_at is null and age_group_id is null;

create or replace function catalog_to_library_status(s text) returns text
language sql immutable as $$ select case s when 'published' then 'approved' else s end $$;
create or replace function library_to_catalog_status(s text) returns text
language sql immutable as $$ select case s when 'approved' then 'published' else s end $$;

-- Upsert the mirror row of one catalog article or translation (by id). No mirror when the title is not
-- part of a topic's lesson plan (e.g. the second of two sub categories with the same name).
create or replace function mirror_catalog_article(p_id uuid) returns void
language plpgsql as $$
declare
  a articles;
  tr article_translations;
  is_tr boolean := false;
  pl record;
  tp taxonomy_topics;
  v_lang text;
begin
  select * into a from articles where id = p_id;
  if not found then
    select * into tr from article_translations where id = p_id;
    if not found then return; end if;
    is_tr := true;
    select * into a from articles where id = tr.article_id;
    v_lang := tr.lang_code;
  else
    v_lang := 'en';
  end if;

  select topic_key, lesson_index into pl from topic_lesson_titles where article_title_id = a.title_id limit 1;
  if not found then return; end if;
  select * into tp from taxonomy_topics where topic_key = pl.topic_key;
  if is_tr and not exists (select 1 from articles_library where id = a.id) then return; end if;
  if exists (select 1 from articles_library x
              where x.deleted_at is null and x.age_group_id is null and x.topic_key = pl.topic_key
                and x.life_situation = 'any' and x.country = 'GLOBAL' and x.language = v_lang
                and x.lesson_index = pl.lesson_index and x.id <> p_id) then
    return;  -- another row already serves this lesson
  end if;

  insert into articles_library as al (id, topic_key, feed_type, age_group_id, life_situation, country, language,
      lesson_index, title, summary, body_md, theory_name, discipline, source_refs, confidence, quiz, action_step,
      dimension_tags, status, reviewed_by, reviewed_at, generated_by_model, prompt_version, translated_from_id,
      machine_translated, catalog_mirror, generation_job_id)
  values (p_id, pl.topic_key, tp.feed_type, null, 'any', 'GLOBAL', v_lang, pl.lesson_index,
      case when is_tr then tr.title else a.title end,
      case when is_tr then tr.summary else a.summary end,
      case when is_tr then tr.body_md else a.body_md end,
      a.theory_name, a.discipline, a.source_refs, a.confidence,
      case when is_tr then tr.quiz else a.quiz end,
      case when is_tr then tr.action_step else a.action_step end,
      a.dimension_tags,
      catalog_to_library_status(case when is_tr then tr.status else a.status end),
      case when is_tr then tr.reviewed_by else a.reviewed_by end,
      case when is_tr then tr.reviewed_at else a.reviewed_at end,
      case when is_tr then tr.model else a.model end,
      case when is_tr then tr.prompt_version else a.prompt_version end,
      case when is_tr then a.id else null end,
      is_tr and tr.machine_translated, true,
      case when is_tr then tr.generation_job_id else a.generation_job_id end)
  on conflict (id) do update set
      title = excluded.title, summary = excluded.summary, body_md = excluded.body_md,
      theory_name = excluded.theory_name, source_refs = excluded.source_refs, quiz = excluded.quiz,
      action_step = excluded.action_step, dimension_tags = excluded.dimension_tags, status = excluded.status,
      reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at
    where (al.title, al.summary, al.body_md, al.theory_name, al.source_refs, al.quiz, al.action_step,
           al.dimension_tags, al.status)
          is distinct from
          (excluded.title, excluded.summary, excluded.body_md, excluded.theory_name, excluded.source_refs,
           excluded.quiz, excluded.action_step, excluded.dimension_tags, excluded.status);
end $$;

create or replace function trg_catalog_mirror() returns trigger
language plpgsql as $$
begin
  perform mirror_catalog_article(new.id);
  return null;
end $$;
drop trigger if exists trg_articles_mirror on articles;
create trigger trg_articles_mirror after insert or update on articles
  for each row execute function trg_catalog_mirror();
drop trigger if exists trg_article_translations_mirror on article_translations;
create trigger trg_article_translations_mirror after insert or update on article_translations
  for each row execute function trg_catalog_mirror();

-- A translation follows its master's review: when the master moves from X to Y, translations still at X move too.
create or replace function trg_articles_cascade_status() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status then
    update article_translations
       set status = new.status, reviewed_by = new.reviewed_by, reviewed_at = new.reviewed_at
     where article_id = new.id and status = old.status;
  end if;
  return null;
end $$;
drop trigger if exists trg_articles_cascade on articles;
create trigger trg_articles_cascade after update of status on articles
  for each row execute function trg_articles_cascade_status();

-- Review queue / reports / admin edits on a mirror row flow back to the catalog tables.
create or replace function trg_library_to_catalog() returns trigger
language plpgsql as $$
declare v_status text := library_to_catalog_status(case when new.deleted_at is not null then 'archived' else new.status end);
begin
  if not new.catalog_mirror then return null; end if;
  update articles set status = v_status, title = new.title, summary = new.summary, body_md = new.body_md,
         theory_name = new.theory_name, source_refs = new.source_refs, quiz = new.quiz,
         action_step = new.action_step, reviewed_by = new.reviewed_by, reviewed_at = new.reviewed_at
   where id = new.id
     and (status, title, summary, body_md, theory_name, source_refs, quiz, action_step)
         is distinct from (v_status, new.title, new.summary, new.body_md, new.theory_name, new.source_refs,
                           new.quiz, new.action_step);
  update article_translations set status = v_status, title = new.title, summary = new.summary,
         body_md = new.body_md, quiz = new.quiz, action_step = new.action_step,
         reviewed_by = new.reviewed_by, reviewed_at = new.reviewed_at
   where id = new.id
     and (status, title, summary, body_md, quiz, action_step)
         is distinct from (v_status, new.title, new.summary, new.body_md, new.quiz, new.action_step);
  return null;
end $$;
drop trigger if exists trg_articles_library_to_catalog on articles_library;
create trigger trg_articles_library_to_catalog after update on articles_library
  for each row execute function trg_library_to_catalog();

-- ---------------------------------------------------------------------------
-- Job functions (all atomic; the worker never does read-then-write in Node).
-- ---------------------------------------------------------------------------

-- Create a generate job for the given titles. Titles that are done, already queued in another job or that
-- already have an article are skipped. Returns {job_id, total, skipped}.
create or replace function studio_create_generate_job(p_actor uuid, p_title_ids uuid[], p_model text,
  p_concurrency int, p_words_min int, p_words_max int, p_est numeric)
returns jsonb language plpgsql as $$
declare v_job uuid; v_ids uuid[]; v_n int; v_asked int := coalesce(array_length(p_title_ids, 1), 0);
begin
  -- Lock the candidate rows so two admins starting at the same moment cannot queue the same title twice.
  perform 1 from article_titles where id = any(p_title_ids) order by id for update;
  select array_agg(s.id order by s.ord) into v_ids
    from (select t.id, min(x.ord) as ord
            from unnest(p_title_ids) with ordinality as x(id, ord)
            join article_titles t on t.id = x.id
           where t.status in ('pending','failed')
             and not exists (select 1 from articles a where a.title_id = t.id)
           group by t.id) s;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    return jsonb_build_object('job_id', null, 'total', 0, 'skipped', v_asked);
  end if;
  insert into generation_jobs (created_by, type, status, model, concurrency, words_min, words_max, total, est_cost_usd, params)
  values (p_actor, 'generate', 'queued', p_model, p_concurrency, p_words_min, p_words_max, v_n, p_est,
          jsonb_build_object('titles', v_n))
  returning id into v_job;
  insert into generation_job_items (job_id, position, title_id)
  select v_job, u.ord, u.id from unnest(v_ids) with ordinality as u(id, ord);
  update article_titles set status = 'queued', error = null where id = any(v_ids);
  return jsonb_build_object('job_id', v_job, 'total', v_n, 'skipped', v_asked - v_n);
end $$;

-- Create a translate job: English articles (published or draft) without a translation in p_lang and not
-- waiting in another open translate job for that language.
create or replace function studio_create_translate_job(p_actor uuid, p_lang text, p_article_ids uuid[],
  p_model text, p_concurrency int, p_est numeric)
returns jsonb language plpgsql as $$
declare v_job uuid; v_ids uuid[]; v_n int; v_asked int := coalesce(array_length(p_article_ids, 1), 0);
begin
  if p_lang = 'en' or not exists (select 1 from languages where code = p_lang and active) then
    raise exception 'BAD_LANGUAGE';
  end if;
  select array_agg(s.id order by s.ord) into v_ids
    from (select a.id, min(x.ord) as ord
            from unnest(p_article_ids) with ordinality as x(id, ord)
            join articles a on a.id = x.id
           where a.status in ('published','draft')
             and not exists (select 1 from article_translations t where t.article_id = a.id and t.lang_code = p_lang)
             and not exists (select 1 from generation_job_items i join generation_jobs j on j.id = i.job_id
                              where i.article_id = a.id and j.type = 'translate' and j.lang_code = p_lang
                                and j.status in ('queued','running','paused') and i.status in ('pending','running'))
           group by a.id) s;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    return jsonb_build_object('job_id', null, 'total', 0, 'skipped', v_asked);
  end if;
  insert into generation_jobs (created_by, type, status, lang_code, model, concurrency, total, est_cost_usd, params)
  values (p_actor, 'translate', 'queued', p_lang, p_model, p_concurrency, v_n, p_est,
          jsonb_build_object('articles', v_n, 'lang', p_lang))
  returning id into v_job;
  insert into generation_job_items (job_id, position, article_id)
  select v_job, u.ord, u.id from unnest(v_ids) with ordinality as u(id, ord);
  return jsonb_build_object('job_id', v_job, 'total', v_n, 'skipped', v_asked - v_n);
end $$;

-- Hand the worker up to p_n pending items of a running job (skip locked: two workers never share one).
create or replace function studio_claim_items(p_job uuid, p_n int)
returns setof generation_job_items language plpgsql as $$
begin
  if not exists (select 1 from generation_jobs where id = p_job and status = 'running') then return; end if;
  return query
    with c as (
      select id from generation_job_items
       where job_id = p_job and status = 'pending'
       order by position limit p_n
       for update skip locked)
    update generation_job_items i
       set status = 'running', attempts = i.attempts + 1, started_at = now(), error = null
      from c where i.id = c.id
    returning i.*;
  update article_titles t set status = 'generating'
    from generation_job_items i
   where i.job_id = p_job and i.status = 'running' and i.title_id = t.id and t.status = 'queued';
end $$;

-- Record one item's result and update the title and the job counters in one transaction.
-- p_status: done | skipped | failed. A job whose last item finishes becomes 'completed'.
create or replace function studio_finish_item(p_item bigint, p_status text, p_error text, p_result uuid,
  p_in int, p_out int, p_cost numeric)
returns jsonb language plpgsql as $$
declare it generation_job_items; j generation_jobs;
begin
  update generation_job_items
     set status = p_status, error = left(p_error, 300), result_id = p_result, finished_at = now(),
         input_tokens = coalesce(input_tokens, 0) + coalesce(p_in, 0),
         output_tokens = coalesce(output_tokens, 0) + coalesce(p_out, 0),
         cost_usd = coalesce(cost_usd, 0) + coalesce(p_cost, 0)
   where id = p_item and status = 'running'
  returning * into it;
  if not found then return null; end if;

  if it.title_id is not null then
    update article_titles t set
        status = case
                   when exists (select 1 from articles a where a.title_id = t.id) then 'done'
                   when p_status = 'failed' then 'failed'
                   else 'pending' end,
        article_id = (select a.id from articles a where a.title_id = t.id),
        error = case when p_status = 'failed' then left(p_error, 300) else null end
     where t.id = it.title_id;
  end if;

  update generation_jobs set
      done = done + 1,
      created_count = created_count + (p_status = 'done')::int,
      translated_count = translated_count + ((p_status = 'done') and type = 'translate')::int,
      skipped_count = skipped_count + (p_status = 'skipped')::int,
      failed_count = failed_count + (p_status = 'failed')::int,
      input_tokens = input_tokens + coalesce(p_in, 0),
      output_tokens = output_tokens + coalesce(p_out, 0),
      cost_usd = cost_usd + coalesce(p_cost, 0)
   where id = it.job_id
  returning * into j;

  if j.status = 'running' and not exists (select 1 from generation_job_items
                                            where job_id = j.id and status in ('pending','running')) then
    update generation_jobs set status = 'completed', current_item = null, finished_at = now()
     where id = j.id returning * into j;
  end if;
  return jsonb_build_object('job_status', j.status, 'done', j.done, 'total', j.total);
end $$;

-- Put an unfinished item back in the queue (pause during a retry wait, AI switched off, restart).
create or replace function studio_release_item(p_item bigint, p_error text default null)
returns void language plpgsql as $$
declare it generation_job_items;
begin
  update generation_job_items set status = 'pending', started_at = null, error = left(p_error, 300)
   where id = p_item and status = 'running' returning * into it;
  if found and it.title_id is not null then
    update article_titles set status = 'queued' where id = it.title_id and status = 'generating';
  end if;
end $$;

-- After a server restart: running items go back to pending (their titles back to queued).
create or replace function studio_recover() returns int
language plpgsql as $$
declare v int;
begin
  with x as (update generation_job_items i set status = 'pending', started_at = null
               from generation_jobs j
              where j.id = i.job_id and i.status = 'running' and j.type in ('generate','translate')
             returning i.title_id)
  select count(*) into v from x;
  update article_titles t set status = 'queued'
   where t.status = 'generating'
     and not exists (select 1 from generation_job_items i where i.title_id = t.id and i.status = 'running');
  return v;
end $$;

-- Cancel: pending items are dropped and their titles return to pending (or failed when they had failed before).
create or replace function studio_cancel_job(p_job uuid) returns jsonb
language plpgsql as $$
declare v int;
begin
  update generation_jobs set status = 'cancelled', current_item = null, finished_at = now()
   where id = p_job and type in ('generate','translate') and status in ('queued','running','paused');
  if not found then raise exception 'JOB_NOT_ACTIVE'; end if;
  with x as (update generation_job_items set status = 'cancelled', finished_at = now()
              where job_id = p_job and status = 'pending' returning title_id)
  update article_titles t set status = case when t.error is not null then 'failed' else 'pending' end
    from x where x.title_id = t.id and t.status = 'queued';
  get diagnostics v = row_count;
  return jsonb_build_object('released_titles', v);
end $$;

-- Retry the failed items of a job: back to pending, job re-queued.
create or replace function studio_retry_failed(p_job uuid) returns jsonb
language plpgsql as $$
declare v int; j generation_jobs;
begin
  select * into j from generation_jobs where id = p_job and type in ('generate','translate') for update;
  if not found then raise exception 'JOB_NOT_FOUND'; end if;
  if j.status in ('queued','running') then raise exception 'JOB_ACTIVE'; end if;
  with x as (
    update generation_job_items i set status = 'pending', attempts = 0, error = null, finished_at = null
     where i.job_id = p_job and i.status = 'failed'
       and (i.title_id is null or not exists (select 1 from articles a where a.title_id = i.title_id))
       and (i.title_id is null or not exists (                      -- not queued again in another job
             select 1 from generation_job_items o join generation_jobs oj on oj.id = o.job_id
              where o.title_id = i.title_id and o.job_id <> p_job and o.status in ('pending','running')))
    returning i.title_id)
  select count(*) into v from x;
  if v = 0 then return jsonb_build_object('retried', 0); end if;
  update article_titles t set status = 'queued', error = null
   where t.id in (select title_id from generation_job_items where job_id = p_job and status = 'pending')
     and t.status in ('failed','pending');
  update generation_jobs set status = 'queued', done = done - v, failed_count = greatest(failed_count - v, 0),
         finished_at = null, error = null, paused_reason = null
   where id = p_job;
  return jsonb_build_object('retried', v);
end $$;

-- ---------------------------------------------------------------------------
-- Dashboard counts (counts only; never loads the rows).
-- ---------------------------------------------------------------------------
create or replace function studio_category_counts()
returns table (id uuid, code text, name_en text, name_si text, sort_order int, titles int, done int,
               pending int, queued int, failed int, published int, drafts int, translations jsonb)
language sql stable as $$
  with t as (
    select s.category_id,
           count(*)::int as titles,
           count(*) filter (where at.status = 'done')::int as done,
           count(*) filter (where at.status = 'pending')::int as pending,
           count(*) filter (where at.status in ('queued','generating'))::int as queued,
           count(*) filter (where at.status = 'failed')::int as failed
      from article_titles at join subcategories s on s.id = at.subcategory_id
     group by s.category_id),
  a as (
    select category_id,
           count(*) filter (where status = 'published')::int as published,
           count(*) filter (where status = 'draft')::int as drafts
      from articles group by category_id),
  tr as (
    select x.category_id, jsonb_object_agg(x.lang_code, x.n) as translations
      from (select a.category_id, t.lang_code, count(*)::int as n
              from article_translations t join articles a on a.id = t.article_id
             group by 1, 2) x
     group by x.category_id)
  select c.id, c.code, c.name_en, c.name_si, c.sort_order,
         coalesce(t.titles, 0), coalesce(t.done, 0), coalesce(t.pending, 0), coalesce(t.queued, 0),
         coalesce(t.failed, 0), coalesce(a.published, 0), coalesce(a.drafts, 0),
         coalesce(tr.translations, '{}'::jsonb)
    from categories c
    left join t on t.category_id = c.id
    left join a on a.category_id = c.id
    left join tr on tr.category_id = c.id
   order by c.sort_order;
$$;

-- Per sub category of one category; with p_lang also how many English articles are translated into it.
create or replace function studio_subcategory_counts(p_category uuid, p_lang text default null)
returns table (id uuid, code text, name_en text, name_si text, sort_order int, sensitive boolean,
               titles int, done int, pending int, queued int, failed int, articles int, translated int,
               translations jsonb)
language sql stable as $$
  with t as (
    select at.subcategory_id,
           count(*)::int as titles,
           count(*) filter (where at.status = 'done')::int as done,
           count(*) filter (where at.status = 'pending')::int as pending,
           count(*) filter (where at.status in ('queued','generating'))::int as queued,
           count(*) filter (where at.status = 'failed')::int as failed
      from article_titles at join subcategories s on s.id = at.subcategory_id
     where s.category_id = p_category
     group by at.subcategory_id),
  a as (
    select subcategory_id, count(*) filter (where status in ('published','draft'))::int as n
      from articles where category_id = p_category group by subcategory_id),
  tr as (
    select x.subcategory_id, jsonb_object_agg(x.lang_code, x.n) as translations,
           coalesce(sum(x.n) filter (where x.lang_code = p_lang), 0)::int as translated
      from (select a.subcategory_id, t.lang_code, count(*)::int as n
              from article_translations t join articles a on a.id = t.article_id
             where a.category_id = p_category
             group by 1, 2) x
     group by x.subcategory_id)
  select s.id, s.code, s.name_en, s.name_si, s.sort_order, s.sensitive,
         coalesce(t.titles, 0), coalesce(t.done, 0), coalesce(t.pending, 0), coalesce(t.queued, 0),
         coalesce(t.failed, 0), coalesce(a.n, 0), coalesce(tr.translated, 0),
         coalesce(tr.translations, '{}'::jsonb)
    from subcategories s
    left join t on t.subcategory_id = s.id
    left join a on a.subcategory_id = s.id
    left join tr on tr.subcategory_id = s.id
   where s.category_id = p_category
   order by s.sort_order;
$$;

create or replace function studio_totals() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'titles', (select count(*) from article_titles),
    'done', (select count(*) from article_titles where status = 'done'),
    'pending', (select count(*) from article_titles where status = 'pending'),
    'queued', (select count(*) from article_titles where status in ('queued','generating')),
    'failed', (select count(*) from article_titles where status = 'failed'),
    'articles', (select count(*) from articles),
    'published', (select count(*) from articles where status = 'published'),
    'drafts', (select count(*) from articles where status = 'draft'),
    'tokens_in', (select coalesce(sum(input_tokens), 0) from articles),
    'tokens_out', (select coalesce(sum(output_tokens), 0) from articles),
    'cost_usd', (select coalesce(sum(cost_usd), 0) from articles)
                + (select coalesce(sum(cost_usd), 0) from article_translations),
    'languages', coalesce((
      select jsonb_agg(jsonb_build_object('code', l.code, 'name', l.english_name,
               'native', l.native_name,
               'published', coalesce(x.published, 0), 'drafts', coalesce(x.drafts, 0),
               'total', coalesce(x.total, 0)) order by l.sort_order)
        from languages l
        left join (select lang_code,
                          count(*) filter (where status = 'published') as published,
                          count(*) filter (where status = 'draft') as drafts,
                          count(*) as total
                     from article_translations group by lang_code) x on x.lang_code = l.code
       where l.active and l.code <> 'en'), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Feed: catalog mirrors (age_group_id null) serve every band. As in 0015, plus a catalog article is served to
-- every band, GLOBAL, also for country-sensitive topics (DECISION: a catalog article is general and says
-- "verify with official sources" for local rules). The return type is unchanged (earlier migrations re-create
-- this function when setup.sql is re-run); feedService looks up whether a master is a catalog article and the
-- planned title of a miss itself.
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
-- RLS (defence in depth; the API uses the service role): app users may read published articles only.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    drop policy if exists published_read on articles;
    create policy published_read on articles for select using (status = 'published');
    drop policy if exists published_read on article_translations;
    create policy published_read on article_translations for select using (status = 'published');
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on articles, article_translations, generation_job_items from anon, authenticated;
    grant select on articles, article_translations to anon, authenticated;  -- rows limited by the policy
    revoke execute on function studio_create_generate_job(uuid, uuid[], text, int, int, int, numeric),
      studio_create_translate_job(uuid, text, uuid[], text, int, numeric), studio_claim_items(uuid, int),
      studio_finish_item(bigint, text, text, uuid, int, int, numeric), studio_release_item(bigint, text),
      studio_recover(), studio_cancel_job(uuid), studio_retry_failed(uuid), studio_category_counts(),
      studio_subcategory_counts(uuid, text), studio_totals(), mirror_catalog_article(uuid)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on articles, article_translations, generation_job_items to service_role;
    grant usage, select on sequence generation_job_items_id_seq to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
