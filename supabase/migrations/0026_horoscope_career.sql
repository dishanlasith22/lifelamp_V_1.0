-- 0026: My Stars, career guess (admin decision, Dec 2026). Ten classical methods read from the SAVED chart
-- (server/src/services/astro/career.js, rules in careerConfig.js; no AI, free). The result is cached here so later
-- features can match people to jobs: top_fields (kinds of work, best first) and work_mode (job / business / both).
-- It is worked out again when the rules change, after 7 days (today's dasha and transits move on) or when the chart
-- changes (this trigger drops it).
-- PRIVACY: derived from the chart only (no birth date, time or place); owner-only; deleted with the chart.

create table if not exists horoscope_career (
  user_id uuid primary key references horoscope_charts(user_id) on delete cascade,
  rules_version int not null,
  result jsonb not null,                          -- the 10 methods, the summary and the debug details
  top_fields text[] not null default '{}',        -- e.g. {trade, accounting, media, it, ...}, best first
  work_mode text check (work_mode in ('job', 'business', 'both')),  -- null = no birth time
  computed_at timestamptz not null default now()
);
-- For matching people to jobs by kind of work later.
create index if not exists horoscope_career_fields on horoscope_career using gin (top_fields);

-- A new chart (correction) makes the old result wrong: drop it.
create or replace function drop_horoscope_career() returns trigger
language plpgsql as $$
begin
  if new.chart is distinct from old.chart then
    delete from horoscope_career where user_id = new.user_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_horoscope_charts_drop_career on horoscope_charts;
create trigger trg_horoscope_charts_drop_career after update of chart on horoscope_charts
  for each row execute function drop_horoscope_career();

alter table horoscope_career enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on horoscope_career from anon, authenticated;
    revoke execute on function drop_horoscope_career() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on horoscope_career to service_role;
  end if;
end $$;
