-- 0011: Content studio (bulk article generation jobs, AI content assistant) and category-scoped
-- article reviewers. Idempotent.

-- ---------------------------------------------------------------------------
-- Article reviewer role: can only review (approve / reject / edit) draft articles of the categories
-- an admin assigned to them. Ranked below moderator.
-- ---------------------------------------------------------------------------
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check
  check (role in ('user','reviewer','moderator','admin','super_admin'));

create table if not exists reviewer_categories (
  user_id uuid not null references users(id) on delete cascade,
  category_id uuid not null references life_categories(id) on delete cascade,
  granted_by uuid references users(id) on delete set null,
  created_at timestamptz default now(),
  primary key (user_id, category_id)
);
create index if not exists reviewer_categories_category on reviewer_categories (category_id);
alter table reviewer_categories enable row level security;

-- ---------------------------------------------------------------------------
-- Bulk generation jobs. The server runs one job at a time in the background; the admin page polls
-- the counters for its progress bar. Items are planned from the database when the job runs, so a
-- restarted job simply skips what already exists.
-- ---------------------------------------------------------------------------
create table if not exists generation_jobs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references users(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','running','done','cancelled','failed')),
  params jsonb not null,
  total int not null default 0,              -- planned steps (generations + translations)
  done int not null default 0,               -- finished steps, whatever the result
  created_count int not null default 0,      -- new master articles saved
  translated_count int not null default 0,   -- translations saved
  skipped_count int not null default 0,      -- already existed / no real theory / locked
  failed_count int not null default 0,
  current_item text,
  est_cost_usd numeric(12,6),
  budget_usd numeric(12,6),                   -- the job stops when its real cost reaches this
  cost_usd numeric(12,6) not null default 0,
  cancel_requested boolean not null default false,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists generation_jobs_created on generation_jobs (created_at desc);
create index if not exists generation_jobs_status on generation_jobs (status) where status in ('queued','running');
alter table generation_jobs enable row level security;
drop trigger if exists trg_generation_jobs_updated_at on generation_jobs;
create trigger trg_generation_jobs_updated_at before update on generation_jobs
  for each row execute function set_updated_at();

alter table articles_library add column if not exists generation_job_id uuid references generation_jobs(id) on delete set null;
create index if not exists articles_library_job on articles_library (generation_job_id) where generation_job_id is not null;

-- Exact cost per job: every Gemini call made for a job carries its id.
alter table ai_call_log add column if not exists job_id uuid;
create index if not exists ai_call_log_job on ai_call_log (job_id) where job_id is not null;

-- Seconds between Gemini calls in a job (free keys allow ~15 calls a minute).
insert into app_settings (key, value) values ('generation_pace_seconds', '4') on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Approving / rejecting a master article applies the same decision to its draft translations
-- (a translation inherits the master's review, Section 2C).
-- ---------------------------------------------------------------------------
create or replace function cascade_article_review(p_master uuid, p_status text, p_actor uuid)
returns int
language sql as $$
  with x as (
    update articles_library
       set status = p_status, reviewed_by = p_actor, reviewed_at = now()
     where translated_from_id = p_master and status = 'draft' and deleted_at is null
       and p_status in ('approved', 'rejected')
    returning 1)
  select count(*)::int from x;
$$;

-- Topic keys an article reviewer may see (their categories' topics).
create or replace function reviewer_topic_keys(p_user uuid)
returns text[]
language sql stable as $$
  select coalesce(array_agg(distinct ct.topic_key), '{}')
    from reviewer_categories rc
    join category_topics ct on ct.category_id = rc.category_id
   where rc.user_id = p_user;
$$;

-- On account deletion, drop review access too.
create or replace function drop_reviewer_access_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from reviewer_categories where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_reviewer on users;
create trigger trg_users_drop_reviewer after update of deleted_at on users
  for each row execute function drop_reviewer_access_on_delete();

-- Real cost of one job (sum of its Gemini calls).
create or replace function generation_job_cost(p_job uuid)
returns numeric
language sql stable as $$
  select coalesce(sum(est_cost_usd), 0) from ai_call_log where job_id = p_job;
$$;

-- Gemini bill summary for the content studio: all AI use and content work only (UTC).
create or replace function ai_cost_summary()
returns jsonb
language sql stable as $$
  with l as (select * from ai_call_log where created_at >= now() - interval '31 days' and purpose <> 'unknown_key'),
  w as (
    select 'today' k, date_trunc('day', now() at time zone 'utc') at time zone 'utc' f
    union all select 'month', date_trunc('month', now() at time zone 'utc') at time zone 'utc'
    union all select 'last30', now() - interval '30 days')
  select jsonb_build_object(
    'windows', (select jsonb_object_agg(w.k, jsonb_build_object(
        'calls', (select count(*) from l where l.created_at >= w.f),
        'cost_usd', (select coalesce(sum(est_cost_usd), 0) from l where l.created_at >= w.f),
        'content_cost_usd', (select coalesce(sum(est_cost_usd), 0) from l
                               where l.created_at >= w.f and l.purpose in ('article', 'translation', 'studio_chat'))))
      from w),
    'unpriced_models', coalesce((select jsonb_agg(distinct l.model) from l
                                  where not exists (select 1 from ai_model_pricing p where p.model = l.model)), '[]'::jsonb));
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function generation_job_cost(uuid) from public, anon, authenticated;
    revoke execute on function ai_cost_summary() from public, anon, authenticated;
    revoke execute on function cascade_article_review(uuid, text, uuid) from public, anon, authenticated;
    revoke execute on function reviewer_topic_keys(uuid) from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on table reviewer_categories, generation_jobs to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
