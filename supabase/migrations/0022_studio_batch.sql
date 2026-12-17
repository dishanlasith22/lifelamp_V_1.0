-- 0022: Content studio batch jobs (admin decision, Dec 2026): Claude jobs can run through the Anthropic
-- Message Batches API at half price. Results arrive within 24 hours (usually under 1 hour).
-- While a batch is at Anthropic its items stay 'running'; batch_id is kept on the job so a restart, a pause or a
-- closed browser loses nothing: the worker picks the batch up again and saves the results when it has ended.

alter table generation_jobs add column if not exists batch boolean not null default false;
alter table generation_jobs add column if not exists batch_id text;          -- the open batch, null when none
alter table generation_jobs add column if not exists batch_status text;      -- last seen: in_progress | canceling | ended
alter table generation_jobs add column if not exists batch_submitted_at timestamptz;

-- After a server restart: running items go back to pending, EXCEPT those inside an open batch (still paid for
-- and being written at Anthropic; the worker collects them).
create or replace function studio_recover() returns int
language plpgsql as $$
declare v int;
begin
  with x as (update generation_job_items i set status = 'pending', started_at = null
               from generation_jobs j
              where j.id = i.job_id and i.status = 'running' and j.type in ('generate','translate')
                and j.batch_id is null
             returning i.title_id)
  select count(*) into v from x;
  update article_titles t set status = 'queued'
   where t.status = 'generating'
     and not exists (select 1 from generation_job_items i where i.title_id = t.id and i.status = 'running');
  return v;
end $$;

-- Cancel: pending items are dropped and their titles return to pending (or failed when they had failed before).
-- A batch job's running items are dropped too (the API cancels the batch at Anthropic first).
create or replace function studio_cancel_job(p_job uuid) returns jsonb
language plpgsql as $$
declare v int; j generation_jobs;
begin
  update generation_jobs set status = 'cancelled', current_item = null, finished_at = now()
   where id = p_job and type in ('generate','translate') and status in ('queued','running','paused')
  returning * into j;
  if not found then raise exception 'JOB_NOT_ACTIVE'; end if;
  with x as (update generation_job_items set status = 'cancelled', finished_at = now()
              where job_id = p_job
                and (status = 'pending' or (status = 'running' and j.batch_id is not null))
              returning title_id)
  update article_titles t set status = case when t.error is not null then 'failed' else 'pending' end
    from x where x.title_id = t.id and t.status in ('queued','generating');
  get diagnostics v = row_count;
  update generation_jobs set batch_id = null where id = p_job;
  return jsonb_build_object('released_titles', v, 'batch_id', j.batch_id);
end $$;


-- Job creation takes the batch flag, so a batch job can never be started as a normal (full price) job.
drop function if exists studio_create_generate_job(uuid, uuid[], text, int, int, int, numeric);
drop function if exists studio_create_translate_job(uuid, text, uuid[], text, int, numeric);
create or replace function studio_create_generate_job(p_actor uuid, p_title_ids uuid[], p_model text,
  p_concurrency int, p_words_min int, p_words_max int, p_est numeric, p_batch boolean default false)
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
  insert into generation_jobs (created_by, type, status, model, concurrency, words_min, words_max, total, est_cost_usd, batch, params)
  values (p_actor, 'generate', 'queued', p_model, p_concurrency, p_words_min, p_words_max, v_n, p_est, coalesce(p_batch, false),
          jsonb_build_object('titles', v_n))
  returning id into v_job;
  insert into generation_job_items (job_id, position, title_id)
  select v_job, u.ord, u.id from unnest(v_ids) with ordinality as u(id, ord);
  update article_titles set status = 'queued', error = null where id = any(v_ids);
  return jsonb_build_object('job_id', v_job, 'total', v_n, 'skipped', v_asked - v_n);
end $$;

create or replace function studio_create_translate_job(p_actor uuid, p_lang text, p_article_ids uuid[],
  p_model text, p_concurrency int, p_est numeric, p_batch boolean default false)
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
  insert into generation_jobs (created_by, type, status, lang_code, model, concurrency, total, est_cost_usd, batch, params)
  values (p_actor, 'translate', 'queued', p_lang, p_model, p_concurrency, v_n, p_est, coalesce(p_batch, false),
          jsonb_build_object('articles', v_n, 'lang', p_lang))
  returning id into v_job;
  insert into generation_job_items (job_id, position, article_id)
  select v_job, u.ord, u.id from unnest(v_ids) with ordinality as u(id, ord);
  return jsonb_build_object('job_id', v_job, 'total', v_n, 'skipped', v_asked - v_n);
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function studio_recover(), studio_cancel_job(uuid),
      studio_create_generate_job(uuid, uuid[], text, int, int, int, numeric, boolean),
      studio_create_translate_job(uuid, text, uuid[], text, int, numeric, boolean)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function studio_recover(), studio_cancel_job(uuid),
      studio_create_generate_job(uuid, uuid[], text, int, int, int, numeric, boolean),
      studio_create_translate_job(uuid, text, uuid[], text, int, numeric, boolean)
      to service_role;
  end if;
end $$;
