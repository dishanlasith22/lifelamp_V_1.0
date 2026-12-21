-- 0037: AI photos for Personal growth lessons (admin decision, Dec 2026).
-- Personal growth (පුද්ගල වර්ධනය) lessons are written from chat topics straight into articles_library; they have
-- no catalog row (catalog_mirror = false), so the Photo studio (0033) never saw them. Now:
--   * articles_library keeps its own photo description (image_prompt / image_prompt_style, as articles has),
--   * photo job items point at articles_library: every catalog article is mirrored there with the SAME id
--     (0016), so catalog jobs keep working and Personal growth lessons can be job items too,
--   * the studio lists them as one extra "category" with a fixed id (photo_growth_id()), and jobs, single
--     "make photo now" jobs and automatic new-article photos include them.
-- Lessons = articles_library masters (translated_from_id null) that are not catalog mirrors, approved or draft.

alter table articles_library add column if not exists image_prompt text;
alter table articles_library add column if not exists image_prompt_style text;
alter table articles_library drop constraint if exists articles_library_image_prompt_style_check;
alter table articles_library add constraint articles_library_image_prompt_style_check
  check (image_prompt_style is null or image_prompt_style in ('blend', 'simple', 'manual'));

-- Job items: articles(id) → articles_library(id). All existing items are catalog articles, mirrored with the same id.
alter table photo_job_items drop constraint if exists photo_job_items_article_id_fkey;
alter table photo_job_items add constraint photo_job_items_article_id_fkey
  foreign key (article_id) references articles_library(id) on delete cascade;

alter table photo_jobs add column if not exists source text not null default 'catalog';
alter table photo_jobs drop constraint if exists photo_jobs_source_check;
alter table photo_jobs add constraint photo_jobs_source_check check (source in ('catalog', 'growth'));

-- The studio's id for the Personal growth "category" (not a row of categories; the server knows it too).
create or replace function photo_growth_id() returns uuid
language sql immutable as $$ select '00000000-0000-4000-8000-00000000a001'::uuid $$;

create or replace function photo_growth_lessons()
returns table (id uuid, title text, status text, topic_key text, topic_label text, image_prompt text,
               created_at timestamptz)
language sql stable as $$
  select l.id, l.title, case l.status when 'approved' then 'published' else l.status end,
         l.topic_key, coalesce(t.labels->>'en', l.topic_key), l.image_prompt, l.created_at
    from articles_library l
    left join taxonomy_topics t on t.topic_key = l.topic_key
   where not coalesce(l.catalog_mirror, false)
     and l.translated_from_id is null
     and l.deleted_at is null
     and l.status in ('approved', 'draft');
$$;

create or replace function photo_studio_categories()
returns table (id uuid, code text, name_en text, articles int, with_ai int, with_photo int, with_prompt int)
language sql stable as $$
  select x.id, x.code, x.name_en, x.articles, x.with_ai, x.with_photo, x.with_prompt
    from (
      select c.id, c.code, c.name_en,
             count(a.id)::int as articles,
             count(a.id) filter (where exists (select 1 from article_photos p
                                                where p.article_id = a.id and p.provider = 'ai'))::int as with_ai,
             count(a.id) filter (where exists (select 1 from article_photos p
                                                where p.article_id = a.id))::int as with_photo,
             count(a.id) filter (where a.image_prompt is not null)::int as with_prompt,
             0 as grp, c.sort_order as srt
        from categories c
        left join articles a on a.category_id = c.id and a.status in ('published', 'draft')
       group by c.id, c.code, c.name_en, c.sort_order
      union all
      select photo_growth_id(), 'PG', 'Personal growth (chat lessons)',
             count(g.id)::int,
             count(g.id) filter (where exists (select 1 from article_photos p
                                                where p.article_id = g.id and p.provider = 'ai'))::int,
             count(g.id) filter (where exists (select 1 from article_photos p where p.article_id = g.id))::int,
             count(g.id) filter (where g.image_prompt is not null)::int,
             1, 0
        from photo_growth_lessons() g
    ) x
   order by x.grp, x.srt, x.code;
$$;

-- Articles of one category (optionally one sub category); the Personal growth id lists its lessons, with the topic
-- as the "sub category" (p_sub is ignored there). p_filter: no_ai | no_photo | ai | no_prompt | all.
create or replace function photo_studio_articles(p_category uuid, p_sub uuid, p_filter text, p_search text,
                                                 p_limit int, p_offset int)
returns table (id uuid, title text, status text, sub_code text, sub_name text, image_prompt text,
               ai_url text, stock_photos int, last_error text, in_job boolean, total bigint)
language sql stable as $$
  with src as (
    select a.id, a.title, a.status, s.code as sub_code, s.name_en as sub_name, a.image_prompt,
           s.sort_order as s_sort, t.sort_order as t_sort, null::timestamptz as made
      from articles a
      join subcategories s on s.id = a.subcategory_id
      join article_titles t on t.id = a.title_id
     where p_category is distinct from photo_growth_id()
       and a.category_id = p_category and a.status in ('published', 'draft')
       and (p_sub is null or a.subcategory_id = p_sub)
    union all
    select g.id, g.title, g.status, g.topic_key, g.topic_label, g.image_prompt, 0, 0, g.created_at
      from photo_growth_lessons() g
     where p_category = photo_growth_id()
  ),
  base as (
    select r.*,
           (select p.url from article_photos p where p.article_id = r.id and p.provider = 'ai'
             order by p.position limit 1) as ai_url,
           (select count(*)::int from article_photos p where p.article_id = r.id and p.provider <> 'ai')
             as stock_photos
      from src r
     where coalesce(p_search, '') = '' or r.title ilike '%' || p_search || '%'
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
   order by b.s_sort, b.t_sort, b.made desc nulls last, b.id
   limit greatest(1, least(coalesce(p_limit, 50), 500)) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- Create a job: the given articles (catalog or Personal growth), or (p_ids null) every article of the category
-- (or every Personal growth lesson) that matches p_filter. Articles already waiting in another open job are left
-- out. Raises NOTHING_TO_DO / TOO_MANY.
create or replace function photo_create_job(p_actor uuid, p_category uuid, p_ids uuid[], p_filter text,
                                            p_params jsonb, p_max int)
returns photo_jobs
language plpgsql as $$
declare j photo_jobs; n int; v_ids uuid[];
        v_growth boolean := coalesce(p_category = photo_growth_id(), false);
begin
  select coalesce(array_agg(x.id order by x.grp, x.s_sort, x.t_sort, x.made desc, x.id), '{}') into v_ids
    from (select c.id, 0 as grp, s.sort_order as s_sort, t.sort_order as t_sort, null::timestamptz as made,
                 c.image_prompt
            from articles c
            join subcategories s on s.id = c.subcategory_id
            join article_titles t on t.id = c.title_id
           where not v_growth and c.status in ('published', 'draft')
             and (p_category is null or c.category_id = p_category)
          union all
          select g.id, 1, 0, 0, g.created_at, g.image_prompt
            from photo_growth_lessons() g
           where v_growth or p_category is null) x
   where (case when p_ids is not null then x.id = any(p_ids)
               else case coalesce(p_filter, 'no_ai')
                      when 'no_ai' then not exists (select 1 from article_photos p
                                                     where p.article_id = x.id and p.provider = 'ai')
                      when 'no_photo' then not exists (select 1 from article_photos p where p.article_id = x.id)
                      when 'ai' then exists (select 1 from article_photos p
                                              where p.article_id = x.id and p.provider = 'ai')
                      when 'no_prompt' then x.image_prompt is null
                      else true end end)
     and not exists (select 1 from photo_job_items i join photo_jobs pj on pj.id = i.job_id
                      where i.article_id = x.id and i.status in ('pending', 'running')
                        and pj.status in ('queued', 'running', 'paused'));
  n := cardinality(v_ids);
  if n = 0 then raise exception 'NOTHING_TO_DO' using errcode = 'P0001'; end if;
  if n > greatest(p_max, 1) then raise exception 'TOO_MANY' using errcode = 'P0001'; end if;

  insert into photo_jobs (created_by, category_id, source, endpoint, common_prompt, negative_prompt, width, height,
                          steps, guidance, concurrency, replace_stock, overwrite_ai, total, est_cost_usd, budget_usd,
                          params)
  values (p_actor, case when v_growth then null else p_category end,
          case when v_growth then 'growth' else 'catalog' end,
          p_params->>'endpoint', nullif(p_params->>'common_prompt', ''),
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

-- Automatic photos for new articles (setting photo_auto_new): newest published catalog articles with a description,
-- and newest approved Personal growth lessons (their description is written when the photo is made), with no photo.
create or replace function photo_auto_candidates(p_limit int)
returns table (article_id uuid)
language sql stable as $$
  select x.id
    from (select a.id, a.created_at from articles a
           where a.status = 'published' and a.image_prompt is not null
          union all
          select g.id, g.created_at from photo_growth_lessons() g where g.status = 'published') x
   where not exists (select 1 from article_photos p where p.article_id = x.id)
     and not exists (select 1 from photo_job_items i where i.article_id = x.id
                      and (i.status in ('pending', 'running') or (i.status = 'failed' and i.attempts >= 3)))
   order by x.created_at desc
   limit greatest(least(p_limit, 500), 0);
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function photo_growth_id(), photo_growth_lessons(), photo_studio_categories(),
      photo_studio_articles(uuid, uuid, text, text, int, int), photo_create_job(uuid, uuid, uuid[], text, jsonb, int),
      photo_auto_candidates(int)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
