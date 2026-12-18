-- 0025: My Stars, stage 3 (admin decision, Dec 2026): natural traits from the chart.
-- Every trait (intelligence, speech, courage, patience ...) is rated 1 (very weak) .. 5 (very good) by classical
-- rules in server/src/services/astro/traits.js (no AI, free) and saved here with the reasons, so later features can
-- match jobs to a person's traits. Weak traits add lessons to the feed for everyone who accepted the current
-- My Stars terms: they become growth keys with source 'stars' (shown and removable in "What LifeLamp knows about me").
-- PRIVACY: derived from the chart only (no birth date, time or place); owner-only; deleted with the chart.

create table if not exists horoscope_traits (
  user_id uuid not null references horoscope_charts(user_id) on delete cascade,
  trait text not null,                            -- see TRAIT_KEYS in traits.js
  rating smallint not null check (rating between 1 and 5),
  score numeric(6,2) not null,
  reasons jsonb not null,                         -- [{type, effect, ...}] the principles behind the rating
  rules_version int not null,
  created_at timestamptz not null default now(),
  primary key (user_id, trait)
);
-- For matching people to jobs by trait later.
create index if not exists horoscope_traits_trait_rating on horoscope_traits (trait, rating);

-- Where a growth key came from: chat (Objective 2) or the My Stars traits.
alter table user_growth_keys add column if not exists source text not null default 'chat';
alter table user_growth_keys drop constraint if exists user_growth_keys_source_check;
alter table user_growth_keys add constraint user_growth_keys_source_check check (source in ('chat', 'stars'));

-- Which lessons each weak trait feeds (admin: Settings → My Stars). Topics that are not active are skipped.
insert into app_settings (key, value) values ('horoscope_trait_topics', '{
  "patience": ["anger_management", "emotional_regulation"],
  "kindness": ["relationship_communication", "conflict_resolution"],
  "confidence": ["self_confidence", "public_speaking"],
  "leadership": ["self_confidence", "goal_setting"],
  "humility": ["relationship_communication", "social_skills"],
  "honesty": ["relationship_communication", "decision_making"],
  "courage": ["self_confidence", "decision_making"],
  "intelligence": ["study_skills", "critical_thinking"],
  "speech": ["public_speaking", "workplace_communication"],
  "learning": ["study_skills", "exam_preparation"],
  "creativity": ["drawing_art", "writing"],
  "business": ["starting_small_business", "saving_budgeting"],
  "skill": ["time_management", "goal_setting"],
  "focus": ["focus_attention", "procrastination"],
  "emotional_balance": ["stress_management", "emotional_regulation"],
  "love": ["relationship_communication"],
  "family": ["relationship_communication", "conflict_resolution"],
  "social": ["social_skills", "relationship_communication"],
  "trust": ["emotional_regulation", "relationship_communication"],
  "hard_work": ["procrastination", "habit_building"],
  "discipline": ["habit_building", "time_management"],
  "money": ["saving_budgeting", "financial_discipline"],
  "obedience": ["workplace_communication", "first_job_skills"],
  "service": ["social_skills"],
  "respect_elders": ["relationship_communication"],
  "loyalty": ["relationship_communication"],
  "responsibility": ["time_management", "goal_setting"],
  "teamwork": ["workplace_communication", "conflict_resolution"],
  "job_stability": ["first_job_skills", "career_exploration"],
  "peaceful": ["conflict_resolution", "anger_management"],
  "outgoing": ["self_confidence", "social_skills"],
  "gentle_speech": ["relationship_communication", "workplace_communication"],
  "open_mind": ["critical_thinking", "conflict_resolution"]
}'::jsonb) on conflict (key) do nothing;

-- Chat detecting a key the chart added makes it a chat key (it stays when the chart changes).
create or replace function record_growth_key(p_user_id uuid, p_topic_key text, p_signal text)
returns boolean
language plpgsql as $$
declare v_muted boolean;
begin
  select muted into v_muted from user_growth_keys where user_id = p_user_id and topic_key = p_topic_key;
  if coalesce(v_muted, false) then return false; end if;

  insert into user_growth_keys (user_id, topic_key, signal)
  values (p_user_id, p_topic_key, p_signal)
  on conflict (user_id, topic_key) do update
    set strength = case when user_growth_keys.deleted_at is null then user_growth_keys.strength + 1 else 1 end,
        signal = excluded.signal,
        source = 'chat',
        last_detected_at = now(),
        deleted_at = null
  where not user_growth_keys.muted;
  return true;
end $$;

-- Replace the saved traits; with p_feed, make the 'stars' growth keys match p_topics:
-- stars keys no longer wanted are removed (muted ones stay, so "don't track this" is remembered), new ones are
-- added as weakness keys (only active topics, only when auto-tagging is on, never over a muted or chat key).
-- Returns how many keys were added.
create or replace function save_horoscope_traits(p_user uuid, p_version int, p_traits jsonb, p_topics text[],
  p_feed boolean)
returns int language plpgsql as $$
declare v_added int := 0; v_auto boolean;
begin
  if not exists (select 1 from horoscope_charts where user_id = p_user) then return 0; end if;
  delete from horoscope_traits where user_id = p_user;
  insert into horoscope_traits (user_id, trait, rating, score, reasons, rules_version)
  select p_user, x.key, x.rating, x.score, coalesce(x.reasons, '[]'::jsonb), p_version
    from jsonb_to_recordset(p_traits) as x(key text, rating smallint, score numeric, reasons jsonb);

  if not p_feed then return 0; end if;
  delete from user_growth_keys
   where user_id = p_user and source = 'stars' and not muted
     and not (topic_key = any(coalesce(p_topics, '{}')));
  select auto_tagging_enabled into v_auto from users where id = p_user;
  if coalesce(v_auto, false) then
    insert into user_growth_keys (user_id, topic_key, signal, source)
    select p_user, t.topic_key, 'weakness', 'stars'
      from taxonomy_topics t
     where t.topic_key = any(coalesce(p_topics, '{}')) and t.active
    on conflict (user_id, topic_key) do update
      set deleted_at = null, signal = 'weakness', source = 'stars', strength = 1,
          first_detected_at = now(), last_detected_at = now(), next_drip_at = now()
    where user_growth_keys.deleted_at is not null and not user_growth_keys.muted;
    get diagnostics v_added = row_count;
  end if;
  return v_added;
end $$;

-- Deleting the chart removes the lessons it added (muted keys stay as the user's "don't track" choice).
create or replace function drop_stars_growth_keys() returns trigger
language plpgsql as $$
begin
  delete from user_growth_keys where user_id = old.user_id and source = 'stars' and not muted;
  return old;
end $$;
drop trigger if exists trg_horoscope_charts_drop_keys on horoscope_charts;
create trigger trg_horoscope_charts_drop_keys after delete on horoscope_charts
  for each row execute function drop_stars_growth_keys();

alter table horoscope_traits enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on horoscope_traits from anon, authenticated;
    revoke execute on function save_horoscope_traits(uuid, int, jsonb, text[], boolean),
      drop_stars_growth_keys(), record_growth_key(uuid, text, text)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on horoscope_traits to service_role;
    grant execute on function save_horoscope_traits(uuid, int, jsonb, text[], boolean) to service_role;
  end if;
end $$;
