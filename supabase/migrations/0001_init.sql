-- LifeLamp 0001_init.sql — all tables from CLAUDE.md Section 6.
-- Idempotent where possible. RLS is enabled on every table (deny by default);
-- the Node backend uses the service role. Policies that reference auth.uid() are
-- created in 0003_rls.sql only when the Supabase `auth` schema exists.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists vector;
create extension if not exists citext;
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- Shared trigger
-- ---------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 6.2 Users & settings
-- ---------------------------------------------------------------------------
create table if not exists languages (
  code text primary key,
  native_name text not null,
  english_name text not null,
  rtl boolean not null default false,
  speech_locale text,
  font_family text,
  active boolean not null default true,
  sort_order int not null default 0
);

create table if not exists countries (
  code char(2) primary key,
  names jsonb not null,
  default_language text references languages(code),
  active boolean not null default true
);

create table if not exists regions (
  code text primary key,
  country char(2) not null references countries(code),
  names jsonb not null,
  active boolean not null default true
);
create index if not exists regions_country_idx on regions (country);

create table if not exists age_groups (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  min_age smallint not null check (min_age >= 18),
  max_age smallint check (max_age is null or max_age >= min_age),
  labels jsonb not null,
  sort_order int not null,
  active boolean not null default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'age_groups_no_overlap') then
    alter table age_groups add constraint age_groups_no_overlap
      exclude using gist (int4range(min_age, coalesce(max_age, 150), '[]') with &&) where (active);
  end if;
end $$;

create table if not exists life_situations (
  key text primary key,
  labels jsonb not null,
  asks_study_field boolean not null default false,
  asks_work_field boolean not null default false,
  sort_order int not null,
  active boolean not null default true
);

create table if not exists fields (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  parent_id uuid references fields(id),
  scope text not null check (scope in ('study','work','both')),
  labels jsonb not null,
  sort_order int not null,
  active boolean not null default true
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  pi_uid text unique not null,
  pi_username citext unique not null,
  age_group_id uuid references age_groups(id),
  life_situation text references life_situations(key),
  study_field_id uuid references fields(id),
  work_field_id uuid references fields(id),
  gender text check (gender in ('male','female','other','prefer_not_to_say')),
  country char(2) references countries(code),
  region text,
  preferred_language text not null default 'en' references languages(code),
  timezone text not null default 'UTC',
  role text not null default 'user' check (role in ('user','moderator','admin','super_admin')),
  auto_tagging_enabled boolean not null default true,
  terms_accepted_at timestamptz,
  adult_confirmed_at timestamptz,
  reputation_score int not null default 0,
  status text not null default 'active' check (status in ('active','suspended','banned','age_review')),
  suspended_until timestamptz,
  ai_daily_cap int,                                -- per-user override of default_ai_daily_cap_per_user (Section 13)
  ai_blocked boolean not null default false,       -- admin "block AI for this user" (Section 13)
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz
);
create index if not exists users_country_region_idx on users (country, region) where deleted_at is null;

create table if not exists app_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references users(id),
  updated_at timestamptz default now()
);

-- ---------------------------------------------------------------------------
-- 6.3 Taxonomy & articles
-- ---------------------------------------------------------------------------
create table if not exists taxonomy_topics (
  topic_key text primary key,
  feed_type text not null check (feed_type in ('weakness','hobby','age_essential','tech','world')),
  discipline text not null,
  sensitive boolean not null default false,
  country_sensitive boolean not null default false,
  situation_sensitive boolean not null default false,
  min_age smallint not null default 18,
  labels jsonb not null,
  aliases text[] default '{}',
  active boolean not null default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists taxonomy_topics_aliases_idx on taxonomy_topics using gin (aliases);

create table if not exists articles_library (
  id uuid primary key default gen_random_uuid(),
  topic_key text not null references taxonomy_topics(topic_key),
  feed_type text not null,
  age_group_id uuid not null references age_groups(id),
  life_situation text not null default 'any',
  country text not null,
  language text not null,
  lesson_index int not null default 1,
  title text not null,
  summary text not null,
  body_md text not null,
  theory_name text not null,
  discipline text not null,
  source_refs jsonb not null,
  confidence text not null check (confidence in ('high','medium')),
  quiz jsonb,
  action_step text,
  dimension_tags text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','approved','rejected','archived')),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  generated_by_model text,
  prompt_version text,
  translated_from_id uuid references articles_library(id),
  machine_translated boolean not null default false,
  search_tsv tsvector generated always as
    (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(summary,''))) stored,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz
);
create unique index if not exists articles_cache_key
  on articles_library (topic_key, age_group_id, life_situation, country, language, lesson_index)
  where deleted_at is null;
create index if not exists articles_status_lookup_idx
  on articles_library (status, topic_key, age_group_id, country, language) where deleted_at is null;
create index if not exists articles_search_idx on articles_library using gin (search_tsv);

create table if not exists user_delivered_articles (
  user_id uuid references users(id) on delete cascade,
  article_id uuid references articles_library(id),
  delivered_on date not null default current_date,
  feedback text check (feedback in ('helpful','not_helpful')),
  primary key (user_id, article_id)
);
create index if not exists uda_user_day_idx on user_delivered_articles (user_id, delivered_on);

create table if not exists user_article_progress (
  user_id uuid references users(id) on delete cascade,
  article_id uuid references articles_library(id),
  quiz_score int,
  action_done boolean default false,
  completed_at timestamptz default now(),
  primary key (user_id, article_id)
);

create table if not exists article_generation_locks (
  cache_key text primary key,
  locked_at timestamptz default now()
);

-- ---------------------------------------------------------------------------
-- 6.3a Life categories
-- ---------------------------------------------------------------------------
create table if not exists life_categories (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  parent_id uuid references life_categories(id),
  labels jsonb not null,
  descriptions jsonb,
  icon text,
  is_free_always boolean not null default false,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz
);

create table if not exists category_topics (
  category_id uuid references life_categories(id) on delete cascade,
  topic_key text references taxonomy_topics(topic_key),
  sort_order int not null default 0,
  primary key (category_id, topic_key)
);
create index if not exists category_topics_topic_idx on category_topics (topic_key);

create table if not exists category_audience_rules (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references life_categories(id) on delete cascade,
  age_group_id uuid references age_groups(id),
  life_situation text references life_situations(key),
  field_id uuid references fields(id),
  mode text not null check (mode in ('recommended','available','hidden')),
  priority int not null default 0
);
create index if not exists category_audience_rules_cat_idx on category_audience_rules (category_id);

create table if not exists user_categories (
  user_id uuid references users(id) on delete cascade,
  category_id uuid references life_categories(id),
  slot_source text not null check (slot_source in ('free','paid','always_free')),
  status text not null default 'active' check (status in ('active','paused')),
  added_at timestamptz default now(),
  removed_at timestamptz,
  primary key (user_id, category_id, added_at)
);
create unique index if not exists user_categories_one_active
  on user_categories (user_id, category_id) where removed_at is null;

-- ---------------------------------------------------------------------------
-- 6.4 Companion chat, reminders, growth keys, safety
-- ---------------------------------------------------------------------------
create table if not exists ai_roles (
  key text primary key check (key in ('friend','assistant','teacher','parent','mentor','doctor')),
  labels jsonb not null,
  icon text,
  prompt_addon text not null,
  active boolean not null default true,
  sort_order int not null
);

create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  text text not null check (char_length(text) <= 200),
  due_at timestamptz not null,
  repeat text check (repeat in ('daily','weekly','monthly','yearly')),
  status text not null default 'active' check (status in ('active','done','snoozed','cancelled')),
  source text not null default 'manual' check (source in ('manual','chat')),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists reminders_user_status_due_idx on reminders (user_id, status, due_at);

create table if not exists notifications (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  type text not null,
  payload jsonb,
  read_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists notifications_user_idx on notifications (user_id, read_at, created_at desc);

create table if not exists chat_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  role_mode text not null default 'auto',
  summary text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists chat_sessions_user_idx on chat_sessions (user_id, updated_at desc);

create table if not exists chat_messages (
  id bigserial primary key,
  session_id uuid not null references chat_sessions(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  ai_role text,
  content text not null,
  input_mode text check (input_mode in ('text','voice')),
  safety_level text default 'none',
  created_at timestamptz default now()
);
create index if not exists chat_messages_session_idx on chat_messages (session_id, created_at);

create table if not exists user_growth_keys (
  user_id uuid references users(id) on delete cascade,
  topic_key text references taxonomy_topics(topic_key),
  signal text not null check (signal in ('weakness','interest','goal')),
  strength int not null default 1,
  muted boolean not null default false,
  next_lesson_index int not null default 1,
  next_drip_at timestamptz default now(),
  first_detected_at timestamptz default now(),
  last_detected_at timestamptz default now(),
  deleted_at timestamptz,
  primary key (user_id, topic_key)
);

create table if not exists safety_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  level text not null check (level in ('concern','crisis')),
  category text not null,
  source text not null,
  created_at timestamptz default now()
);

create table if not exists helplines (
  id uuid primary key default gen_random_uuid(),
  country char(2) not null,
  category text not null,
  name text not null,
  phone text,
  url text,
  hours text,
  languages text[],
  verified_at date
);
create index if not exists helplines_country_idx on helplines (country);

-- ---------------------------------------------------------------------------
-- 6.5 Physical intents & match rooms
-- ---------------------------------------------------------------------------
create table if not exists physical_intents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('need','offer')),
  type text not null check (type in ('item','help')),
  item_category text not null,
  title text not null check (char_length(title) <= 80),
  description text check (char_length(description) <= 600),
  photo_path text,
  country char(2) not null,
  region text,
  moderation_status text not null default 'pending'
    check (moderation_status in ('pending','approved','needs_review','rejected')),
  moderation_reasons text[] default '{}',
  embedding vector(768),
  search_tsv tsvector generated always as
    (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,''))) stored,
  status text not null default 'open' check (status in ('open','matched','completed','expired','withdrawn')),
  expires_at timestamptz not null default now() + interval '30 days',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz
);
create index if not exists intents_match_idx on physical_intents (country, region, kind, status)
  where deleted_at is null and moderation_status = 'approved';
create index if not exists intents_tsv_idx on physical_intents using gin (search_tsv);
create index if not exists intents_title_trgm_idx on physical_intents using gin (title gin_trgm_ops);
create index if not exists intents_embedding_idx on physical_intents using hnsw (embedding vector_cosine_ops);

create table if not exists match_requests (
  id uuid primary key default gen_random_uuid(),
  need_intent_id uuid references physical_intents(id),
  offer_intent_id uuid references physical_intents(id),
  requester_id uuid not null references users(id),
  responder_id uuid not null references users(id),
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (need_intent_id, offer_intent_id)
);

create table if not exists match_rooms (
  id uuid primary key default gen_random_uuid(),
  match_request_id uuid unique not null references match_requests(id),
  user_a uuid not null references users(id),
  user_b uuid not null references users(id),
  status text not null default 'open' check (status in ('open','completed','closed','frozen')),
  closed_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists match_messages (
  id bigserial primary key,
  room_id uuid not null references match_rooms(id) on delete cascade,
  sender_id uuid not null references users(id),
  content text not null check (char_length(content) <= 1000),
  flagged boolean default false,
  created_at timestamptz default now()
);
create index if not exists match_messages_room_idx on match_messages (room_id, created_at);

create table if not exists user_blocks (
  blocker_id uuid references users(id) on delete cascade,
  blocked_id uuid references users(id) on delete cascade,
  created_at timestamptz default now(),
  primary key (blocker_id, blocked_id)
);

create table if not exists match_feedback (
  room_id uuid references match_rooms(id),
  from_user uuid references users(id),
  to_user uuid references users(id),
  rating smallint not null check (rating in (-1, 1)),
  tag text,
  created_at timestamptz default now(),
  primary key (room_id, from_user)
);

create table if not exists prohibited_rules (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  pattern text not null,
  language text,
  action text not null check (action in ('reject','review')),
  active boolean default true
);

-- ---------------------------------------------------------------------------
-- 6.6 Lifetime plan
-- ---------------------------------------------------------------------------
create table if not exists dimensions (
  key text primary key check (key in ('language','thinking','attitude','knowledge','skills','values')),
  labels jsonb not null,
  sort_order int not null
);

create table if not exists dimension_levels (
  dimension_key text references dimensions(key),
  level smallint check (level between 1 and 5),
  labels jsonb not null,
  description jsonb not null,
  criteria jsonb not null,
  primary key (dimension_key, level)
);

create table if not exists plan_templates (
  id uuid primary key default gen_random_uuid(),
  age_group_id uuid not null references age_groups(id),
  life_situation text not null default 'any',
  country text not null default 'GLOBAL',
  version int not null default 1,
  active boolean default true,
  unique (age_group_id, life_situation, country, version)
);

create table if not exists plan_template_nodes (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references plan_templates(id) on delete cascade,
  dimension_key text references dimensions(key),
  stage text not null check (stage in ('past','now','next','horizon')),
  title jsonb not null,
  description jsonb not null,
  linked_topic_keys text[] default '{}',
  sort_order int not null,
  parent_node_id uuid references plan_template_nodes(id)
);

create table if not exists user_plan_nodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  template_node_id uuid references plan_template_nodes(id),
  status text not null default 'upcoming' check (status in ('completed','active','upcoming','horizon','skipped')),
  personalized_text text,
  personalized_at timestamptz,
  completed_at timestamptz,
  unique (user_id, template_node_id)
);

create table if not exists user_dimension_scores (
  user_id uuid references users(id) on delete cascade,
  dimension_key text references dimensions(key),
  points int not null default 0,
  level smallint not null default 1,
  updated_at timestamptz default now(),
  primary key (user_id, dimension_key)
);

create table if not exists weekly_reflections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  week_start date not null,
  answers jsonb not null,
  summary text,
  unique (user_id, week_start)
);

-- ---------------------------------------------------------------------------
-- 6.7 Payments, points wallet & AI usage
-- ---------------------------------------------------------------------------
create table if not exists pi_u2a_transactions (
  id uuid primary key default gen_random_uuid(),
  pi_payment_id text unique not null,
  user_id uuid not null references users(id),
  package_id text not null,
  amount numeric(18,7) not null,
  points_to_credit int not null,
  memo text,
  status text not null default 'created'
    check (status in ('created','approved','completed','cancelled','failed')),
  txid text unique,
  credited boolean not null default false,
  raw_payment jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists pi_tx_user_status_idx on pi_u2a_transactions (user_id, status);

create table if not exists point_wallets (
  user_id uuid primary key references users(id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0),
  lifetime_topped_up bigint not null default 0,
  lifetime_spent bigint not null default 0,
  last_topup_at timestamptz,
  updated_at timestamptz default now()
);

create table if not exists points_ledger (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  delta int not null,
  reason text not null check (reason in ('topup','chat_message','voice_transcription','extra_category_week',
                                         'match_chat_open','goods_search','where_to_find','admin_adjust','reversal')),
  ref_type text,
  ref_id text,
  balance_after bigint not null,
  idempotency_key text unique,
  created_at timestamptz default now()
);
create index if not exists points_ledger_user_idx on points_ledger (user_id, created_at desc);

create table if not exists weekly_usage (
  user_id uuid references users(id) on delete cascade,
  week_start date not null,
  chat_messages int not null default 0,
  voice_transcriptions int not null default 0,
  match_chats int not null default 0,
  goods_searches int not null default 0,
  article_generations int not null default 0,
  primary key (user_id, week_start)
);

create table if not exists weekly_billing_runs (
  user_id uuid references users(id) on delete cascade,
  week_start date not null,
  points_charged int not null,
  categories_paused int not null default 0,
  created_at timestamptz default now(),
  primary key (user_id, week_start)
);

create table if not exists ai_model_pricing (
  model text primary key,
  input_usd_per_million numeric(10,4) not null,
  output_usd_per_million numeric(10,4) not null,
  updated_at timestamptz default now()
);

create table if not exists ai_call_log (
  id bigserial primary key,
  user_id uuid references users(id) on delete set null,
  purpose text not null,
  ai_role text,
  model text not null,
  prompt_version text,
  input_tokens int,
  output_tokens int,
  total_tokens int,
  est_cost_usd numeric(12,6),
  latency_ms int,
  success boolean,
  error_code text,
  created_at timestamptz default now()
);
create index if not exists ai_call_log_user_idx on ai_call_log (user_id, created_at desc);
create index if not exists ai_call_log_purpose_idx on ai_call_log (created_at, purpose);

-- ---------------------------------------------------------------------------
-- 6.8 Reports & audit
-- ---------------------------------------------------------------------------
create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references users(id),
  target_type text not null check (target_type in ('user','intent','match_message','article')),
  target_id text not null,
  reason text not null check (reason in ('prohibited_item','scam','harassment','sexual_content','possible_minor',
                                         'violence','spam','wrong_information','other')),
  details text,
  status text not null default 'open' check (status in ('open','reviewing','actioned','dismissed')),
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  created_at timestamptz default now(),
  unique (reporter_id, target_type, target_id)
);

create table if not exists audit_log (
  id bigserial primary key,
  actor_id uuid,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb,
  created_at timestamptz default now()
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['age_groups','users','app_settings','taxonomy_topics','articles_library',
    'life_categories','reminders','chat_sessions','physical_intents','match_requests',
    'pi_u2a_transactions','point_wallets','ai_model_pricing','user_dimension_scores']
  loop
    execute format('drop trigger if exists trg_%1$s_updated_at on %1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on %1$I
                    for each row execute function set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- RLS: enabled on every table, deny by default (no policy = no access for anon/authenticated).
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', r.tablename);
  end loop;
end $$;
