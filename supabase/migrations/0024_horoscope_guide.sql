-- 0024: My Stars, stage 2 (admin decision, Dec 2026): an AI guide that explains the saved chart in plain words
-- (personality, career, yogas and graha strength, the dasha running now).
-- The guide is written once per chart and language, costs points (point_costs.stars_guide, default 20, no weekly
-- free allowance) and is cached here; reading it again is free. Saving a new chart deletes its guides.
-- PRIVACY: only chart features go to the AI (signs, houses, nakshatra, yogas, dasha lords and how long they still
-- run); no birth date, dasha dates, name or Pi username.

create table if not exists horoscope_guides (
  user_id uuid not null references horoscope_charts(user_id) on delete cascade,
  language text not null references languages(code),
  guide jsonb not null,
  model text not null,
  prompt_version text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, language)
);

-- A new chart (correction) makes the old guides wrong: drop them.
create or replace function drop_horoscope_guides() returns trigger
language plpgsql as $$
begin
  if new.chart is distinct from old.chart then
    delete from horoscope_guides where user_id = new.user_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_horoscope_charts_drop_guides on horoscope_charts;
create trigger trg_horoscope_charts_drop_guides after update of chart on horoscope_charts
  for each row execute function drop_horoscope_guides();

-- Price: 20 points, never from the weekly chat allowance (no 'stars_guide' key in weekly_free = 0 free).
update app_settings set value = value || '{"stars_guide": 20}'::jsonb
 where key = 'point_costs' and not (value ? 'stars_guide');
-- Model for the guide; null = the server default (see horoscopeGuideService).
insert into app_settings (key, value) values ('horoscope_guide_model', 'null') on conflict (key) do nothing;

create or replace function spend_action_meta(p_action text, out usage_col text, out free_key text, out cost_key text)
language plpgsql immutable as $$
begin
  case p_action
    when 'chat_message' then usage_col := 'chat_messages'; free_key := 'chat_messages'; cost_key := 'chat_message';
    when 'where_to_find' then usage_col := 'chat_messages'; free_key := 'chat_messages'; cost_key := 'where_to_find';
    when 'voice_transcription' then usage_col := 'voice_transcriptions'; free_key := 'voice_transcriptions'; cost_key := 'voice_transcription';
    when 'goods_search' then usage_col := 'goods_searches'; free_key := 'goods_searches'; cost_key := 'goods_search';
    when 'match_chat_open' then usage_col := 'match_chats'; free_key := 'match_chats'; cost_key := 'match_chat_open';
    -- free_key 'stars_guide' is never set in weekly_free, so the guide is always paid with points.
    when 'stars_guide' then usage_col := 'chat_messages'; free_key := 'stars_guide'; cost_key := 'stars_guide';
    else raise exception 'UNKNOWN_ACTION';
  end case;
end $$;

alter table points_ledger drop constraint if exists points_ledger_reason_check;
alter table points_ledger add constraint points_ledger_reason_check check (reason in (
  'topup', 'chat_message', 'voice_transcription', 'extra_category_week', 'match_chat_open', 'goods_search',
  'where_to_find', 'stars_guide', 'admin_adjust', 'reversal'));

alter table horoscope_guides enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on horoscope_guides from anon, authenticated;
    revoke execute on function drop_horoscope_guides() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on horoscope_guides to service_role;
  end if;
end $$;
