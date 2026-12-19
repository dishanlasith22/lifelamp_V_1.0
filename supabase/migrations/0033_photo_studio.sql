-- 0033: Photo studio (admin decision, Dec 2026). One AI-made photo per catalog article, made with a RunPod image
-- model (Flux by default), one category at a time, from the admin console.
--   * articles.image_prompt: an English description of one photo for the article. Written by the article model
--     together with the article (prompt articleGenerate.v2.6); for older articles the photo worker writes it once
--     with a small AI call and saves it here, so it is never written twice.
--   * article_photos accepts provider 'ai': the image is copied into the public bucket `article-images`
--     (RunPod's own links expire after 7 days) and shown with an "AI-generated image" label instead of a credit.
--   * photo_jobs / photo_job_items: one job per run (a category, a list of articles, the common prompt and the
--     image settings), worked by an in-process worker (services/admin/photoWorker.js).
-- Re-runnable.

alter table articles add column if not exists image_prompt text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'articles_image_prompt_len') then
    alter table articles add constraint articles_image_prompt_len
      check (image_prompt is null or char_length(image_prompt) between 10 and 1500);
  end if;
end $$;

-- AI photos live in our own public bucket (not personal data; served from Supabase's CDN).
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('article-images', 'article-images', true)
    on conflict (id) do update set public = true;
  end if;
end $$;

alter table article_photos add column if not exists storage_path text;
alter table article_photos drop constraint if exists article_photos_provider_check;
alter table article_photos add constraint article_photos_provider_check
  check (provider in ('pexels', 'unsplash', 'ai'));
alter table article_photos drop constraint if exists article_photos_url_check;
alter table article_photos add constraint article_photos_url_check check (
  (provider in ('pexels', 'unsplash') and url ~ '^https://images\.(pexels|unsplash)\.com/')
  or (provider = 'ai' and url ~ '^https://[^/]+/storage/v1/object/public/article-images/'));

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
create table if not exists photo_jobs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references users(id) on delete set null,       -- null = automatic (photo_auto_new)
  category_id uuid references categories(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  endpoint text not null check (endpoint ~ '^[a-z0-9][a-z0-9-]{2,80}$'),   -- RunPod endpoint id
  common_prompt text check (common_prompt is null or char_length(common_prompt) <= 1500),
  negative_prompt text check (negative_prompt is null or char_length(negative_prompt) <= 1000),
  width int not null check (width between 256 and 1536 and width % 64 = 0),
  height int not null check (height between 256 and 1536 and height % 64 = 0),
  steps int not null default 4 check (steps between 1 and 50),
  guidance numeric(4,2) not null default 3.5 check (guidance between 0 and 20),
  concurrency int not null default 2 check (concurrency between 1 and 6),
  replace_stock boolean not null default true,     -- remove Pexels / Unsplash photos of the article
  overwrite_ai boolean not null default false,     -- make a new AI photo even when one exists
  total int not null default 0,
  done int not null default 0,
  saved int not null default 0,
  failed int not null default 0,
  skipped int not null default 0,
  cost_usd numeric(12,6) not null default 0,
  est_cost_usd numeric(12,6),
  budget_usd numeric(12,4),                        -- spending cap; the job pauses when it is reached
  paused_reason text,
  error text,
  params jsonb not null default '{}',
  created_at timestamptz default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz default now()
);
create index if not exists photo_jobs_status on photo_jobs (status, created_at);

create table if not exists photo_job_items (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references photo_jobs(id) on delete cascade,
  article_id uuid not null references articles(id) on delete cascade,
  position int not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'skipped')),
  attempts int not null default 0,
  prompt text,                                     -- the full prompt sent to the image model (history)
  cost_usd numeric(12,6) not null default 0,       -- image + writing the image prompt when it was missing
  image_url text,
  error text,
  finished_at timestamptz,
  created_at timestamptz default now(),
  unique (job_id, article_id)
);
create index if not exists photo_job_items_job on photo_job_items (job_id, status, position);
create index if not exists photo_job_items_article on photo_job_items (article_id, created_at desc);
create index if not exists photo_job_items_finished on photo_job_items (finished_at) where finished_at is not null;
create index if not exists article_photos_ai on article_photos (article_id) where provider = 'ai';

drop trigger if exists trg_photo_jobs_updated_at on photo_jobs;
create trigger trg_photo_jobs_updated_at before update on photo_jobs
  for each row execute function set_updated_at();

insert into app_settings (key, value) values
  ('photo_common_prompt', to_jsonb('Realistic, warm documentary photograph. Soft natural light, true-to-life colours, clean simple composition, gentle depth of field. Any people are adults of different backgrounds shown naturally and respectfully. No text, letters, numbers, signs, logos or watermarks.'::text)),
  ('photo_negative_prompt', to_jsonb('text, letters, words, caption, watermark, logo, signature, blurry, low quality, distorted hands, extra fingers, deformed face, nudity, gore, blood, weapon'::text)),
  ('photo_image_size', '{"width": 1152, "height": 768}'::jsonb),
  ('photo_steps', '4'::jsonb),
  ('photo_auto_new', 'false'::jsonb),
  ('photo_auto_max_per_run', '50'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Counts per catalog category (only articles that can be shown: published or waiting for review).
-- ---------------------------------------------------------------------------
create or replace function photo_studio_categories()
returns table (id uuid, code text, name_en text, articles int, with_ai int, with_photo int, with_prompt int)
language sql stable as $$
  select c.id, c.code, c.name_en,
         count(a.id)::int,
         count(a.id) filter (where exists (select 1 from article_photos p
                                            where p.article_id = a.id and p.provider = 'ai'))::int,
         count(a.id) filter (where exists (select 1 from article_photos p where p.article_id = a.id))::int,
         count(a.id) filter (where a.image_prompt is not null)::int
    from categories c
    left join articles a on a.category_id = c.id and a.status in ('published', 'draft')
   group by c.id, c.code, c.name_en, c.sort_order
   order by c.sort_order, c.code;
$$;

-- Articles of one category (optionally one sub category). p_filter: no_ai | no_photo | ai | no_prompt | all.
create or replace function photo_studio_articles(p_category uuid, p_sub uuid, p_filter text, p_search text,
                                                 p_limit int, p_offset int)
returns table (id uuid, title text, status text, sub_code text, sub_name text, image_prompt text,
               ai_url text, stock_photos int, last_error text, in_job boolean, total bigint)
language sql stable as $$
  with base as (
    select a.id, a.title, a.status, s.code as sub_code, s.name_en as sub_name, a.image_prompt,
           (select p.url from article_photos p where p.article_id = a.id and p.provider = 'ai'
             order by p.position limit 1) as ai_url,
           (select count(*)::int from article_photos p where p.article_id = a.id and p.provider <> 'ai')
             as stock_photos,
           s.sort_order as s_sort, t.sort_order as t_sort
      from articles a
      join subcategories s on s.id = a.subcategory_id
      join article_titles t on t.id = a.title_id
     where a.category_id = p_category and a.status in ('published', 'draft')
       and (p_sub is null or a.subcategory_id = p_sub)
       and (coalesce(p_search, '') = '' or a.title ilike '%' || p_search || '%')
  )
  select b.id, b.title, b.status, b.sub_code, b.sub_name, b.image_prompt, b.ai_url, b.stock_photos,
         (select i.error from photo_job_items i where i.article_id = b.id and i.status = 'failed'
           order by i.finished_at desc nulls last limit 1),
         exists (select 1 from photo_job_items i join photo_jobs j on j.id = i.job_id
                  where i.article_id = b.id and i.status in ('pending', 'running')
                    and j.status in ('queued', 'running', 'paused')),
         count(*) over ()
    from base b
   where case coalesce(p_filter, 'no_ai')
           when 'no_ai' then b.ai_url is null
           when 'no_photo' then b.ai_url is null and b.stock_photos = 0
           when 'ai' then b.ai_url is not null
           when 'no_prompt' then b.image_prompt is null
           else true end
   order by b.s_sort, b.t_sort, b.id
   limit greatest(1, least(coalesce(p_limit, 50), 500)) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Re-count a job from its items; a running job with nothing left open is completed.
create or replace function photo_job_refresh(p_job uuid)
returns photo_jobs
language plpgsql as $$
declare j photo_jobs;
begin
  update photo_jobs pj
     set done = s.done, saved = s.saved, failed = s.failed, skipped = s.skipped, cost_usd = s.cost,
         status = case when pj.status = 'running' and s.open = 0 then 'completed' else pj.status end,
         finished_at = case when pj.status = 'running' and s.open = 0 then now() else pj.finished_at end
    from (select count(*) filter (where status in ('done', 'failed', 'skipped'))::int as done,
                 count(*) filter (where status = 'done')::int as saved,
                 count(*) filter (where status = 'failed')::int as failed,
                 count(*) filter (where status = 'skipped')::int as skipped,
                 count(*) filter (where status in ('pending', 'running'))::int as open,
                 coalesce(sum(cost_usd), 0) as cost
            from photo_job_items where job_id = p_job) s
   where pj.id = p_job
  returning pj.* into j;
  return j;
end $$;

-- Create a job: the given articles, or (p_ids null) every article of the category that matches p_filter.
-- Articles already waiting in another open job are left out. Raises NOTHING_TO_DO / TOO_MANY.
create or replace function photo_create_job(p_actor uuid, p_category uuid, p_ids uuid[], p_filter text,
                                            p_params jsonb, p_max int)
returns photo_jobs
language plpgsql as $$
declare j photo_jobs; n int; v_ids uuid[];
begin
  select coalesce(array_agg(x.id order by x.s_sort, x.t_sort, x.id), '{}') into v_ids
    from (select a.id, s.sort_order as s_sort, t.sort_order as t_sort
            from articles a
            join subcategories s on s.id = a.subcategory_id
            join article_titles t on t.id = a.title_id
           where a.status in ('published', 'draft')
             and (p_category is null or a.category_id = p_category)
             and (case when p_ids is not null then a.id = any(p_ids)
                       else case coalesce(p_filter, 'no_ai')
                              when 'no_ai' then not exists (select 1 from article_photos p
                                                             where p.article_id = a.id and p.provider = 'ai')
                              when 'no_photo' then not exists (select 1 from article_photos p
                                                                where p.article_id = a.id)
                              when 'ai' then exists (select 1 from article_photos p
                                                      where p.article_id = a.id and p.provider = 'ai')
                              when 'no_prompt' then a.image_prompt is null
                              else true end end)
             and not exists (select 1 from photo_job_items i join photo_jobs pj on pj.id = i.job_id
                              where i.article_id = a.id and i.status in ('pending', 'running')
                                and pj.status in ('queued', 'running', 'paused'))) x;
  n := cardinality(v_ids);
  if n = 0 then raise exception 'NOTHING_TO_DO' using errcode = 'P0001'; end if;
  if n > greatest(p_max, 1) then raise exception 'TOO_MANY' using errcode = 'P0001'; end if;

  insert into photo_jobs (created_by, category_id, endpoint, common_prompt, negative_prompt, width, height, steps,
                          guidance, concurrency, replace_stock, overwrite_ai, total, est_cost_usd, budget_usd, params)
  values (p_actor, p_category, p_params->>'endpoint', nullif(p_params->>'common_prompt', ''),
          nullif(p_params->>'negative_prompt', ''), (p_params->>'width')::int, (p_params->>'height')::int,
          coalesce((p_params->>'steps')::int, 4), coalesce((p_params->>'guidance')::numeric, 3.5),
          coalesce((p_params->>'concurrency')::int, 2), coalesce((p_params->>'replace_stock')::boolean, true),
          coalesce((p_params->>'overwrite_ai')::boolean, p_ids is not null), n,
          (p_params->>'est_cost_usd')::numeric * n, (p_params->>'budget_usd')::numeric,
          coalesce(p_params->'extra', '{}'::jsonb))
  returning * into j;
  insert into photo_job_items (job_id, article_id, position)
  select j.id, u.id, u.ord from unnest(v_ids) with ordinality as u(id, ord);
  return j;
end $$;

-- Claim the next pending items of a job (safe with several lanes).
create or replace function photo_claim_items(p_job uuid, p_n int)
returns setof photo_job_items
language sql as $$
  update photo_job_items i set status = 'running', attempts = i.attempts + 1
   where i.id in (select x.id from photo_job_items x
                   where x.job_id = p_job and x.status = 'pending'
                   order by x.position
                   limit greatest(p_n, 1)
                   for update skip locked)
  returning i.*;
$$;

create or replace function photo_finish_item(p_item uuid, p_status text, p_cost numeric, p_prompt text,
                                             p_url text, p_error text)
returns photo_jobs
language plpgsql as $$
declare v_job uuid;
begin
  update photo_job_items
     set status = p_status, cost_usd = cost_usd + coalesce(p_cost, 0), prompt = coalesce(p_prompt, prompt),
         image_url = coalesce(p_url, image_url), error = left(p_error, 300),
         finished_at = case when p_status in ('done', 'failed', 'skipped') then now() else null end
   where id = p_item
  returning job_id into v_job;
  if v_job is null then raise exception 'ITEM_NOT_FOUND'; end if;
  return photo_job_refresh(v_job);
end $$;

-- After a restart nothing is running in memory: put running items back in the queue.
create or replace function photo_recover()
returns int
language sql as $$
  with r as (
    update photo_job_items set status = 'pending' where status = 'running' returning 1
  ) select count(*)::int from r;
$$;

-- Bill and counts for the Photo studio header.
create or replace function photo_studio_summary()
returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'today', (select jsonb_build_object('images', count(*) filter (where status = 'done'),
                                        'cost_usd', coalesce(sum(cost_usd), 0))
                from photo_job_items where finished_at >= date_trunc('day', now())),
    'month', (select jsonb_build_object('images', count(*) filter (where status = 'done'),
                                        'cost_usd', coalesce(sum(cost_usd), 0))
                from photo_job_items where finished_at >= date_trunc('month', now())),
    'all', (select jsonb_build_object('images', count(*) filter (where status = 'done'),
                                      'cost_usd', coalesce(sum(cost_usd), 0))
              from photo_job_items),
    'articles', (select count(*) from articles where status in ('published', 'draft')),
    'with_ai', (select count(distinct p.article_id) from article_photos p
                  join articles a on a.id = p.article_id and a.status in ('published', 'draft')
                 where p.provider = 'ai'),
    'avg_image_cost', (select avg(cost_usd) from (select cost_usd from photo_job_items
                                                   where status = 'done' and cost_usd > 0
                                                   order by finished_at desc limit 50) x));
$$;

-- Newest published articles with an image prompt and no photo at all (automatic job, photo_auto_new).
create or replace function photo_auto_candidates(p_limit int)
returns table (article_id uuid)
language sql stable as $$
  select a.id
    from articles a
   where a.status = 'published' and a.image_prompt is not null
     and not exists (select 1 from article_photos p where p.article_id = a.id)
     and not exists (select 1 from photo_job_items i where i.article_id = a.id
                      and (i.status in ('pending', 'running') or (i.status = 'failed' and i.attempts >= 3)))
   order by a.created_at desc
   limit greatest(least(p_limit, 500), 0);
$$;

alter table photo_jobs enable row level security;
alter table photo_job_items enable row level security;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on photo_jobs, photo_job_items from anon, authenticated;
    revoke execute on function photo_studio_categories(), photo_studio_articles(uuid, uuid, text, text, int, int),
      photo_job_refresh(uuid), photo_create_job(uuid, uuid, uuid[], text, jsonb, int), photo_claim_items(uuid, int),
      photo_finish_item(uuid, text, numeric, text, text, text), photo_recover(), photo_studio_summary(),
      photo_auto_candidates(int)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on photo_jobs, photo_job_items to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
