-- 0023: My Stars, stage 1 (admin decision, Dec 2026): a Sri Lankan / Vedic birth chart for the user's own birth.
-- PRIVACY (guardrail 2): the birth date, time and place are used once to compute the chart and are never stored.
-- Only the computed chart is saved (horoscope_charts), with no date, time, place or time zone field.
-- The feature is off until an admin turns it on (app_settings.horoscope_enabled).

-- ---------------------------------------------------------------------------
-- Places for the birth-place search (GeoNames cities1000 + Sri Lankan villages, CC BY 4.0).
-- Loaded by `npm run db:import-places -w server`. Public reference data, not personal data.
-- ---------------------------------------------------------------------------
create table if not exists places (
  id bigint primary key,                          -- GeoNames id
  name text not null,
  ascii_name text not null,
  alt_names text,                                 -- Sri Lanka only: Sinhala / Tamil spellings for the search
  country char(2) not null,
  admin1 text,                                    -- province / state name, to tell same-name places apart
  lat numeric(8,5) not null,
  lon numeric(8,5) not null,
  timezone text not null,                         -- IANA zone, used with its history (e.g. Asia/Colombo 1996-2006)
  population int not null default 0,
  search_text text generated always as (lower(ascii_name || ' ' || name || ' ' || coalesce(alt_names, ''))) stored
);
create index if not exists places_search_trgm on places using gin (search_text gin_trgm_ops);
create index if not exists places_country_pop on places (country, population desc);

-- Best matches first: exact name, then names starting with the text, then by population.
create or replace function search_places(p_q text, p_country text default null, p_limit int default 10)
returns table (id bigint, name text, admin1 text, country char(2), population int)
language sql stable as $$
  select p.id, p.name, p.admin1, p.country, p.population
    from places p
   where p.search_text like '%' || lower(p_q) || '%'
     and (p_country is null or p.country = p_country)
   order by (lower(p.name) = lower(p_q) or lower(p.ascii_name) = lower(p_q)) desc,
            (lower(p.name) like lower(p_q) || '%' or lower(p.ascii_name) like lower(p_q) || '%') desc,
            p.population desc, p.name
   limit least(greatest(coalesce(p_limit, 10), 1), 20);
$$;

-- ---------------------------------------------------------------------------
-- The chart. One per user. No birth date / time / place columns on purpose.
-- ---------------------------------------------------------------------------
create table if not exists horoscope_charts (
  user_id uuid primary key references users(id) on delete cascade,
  engine_version int not null,
  time_accuracy text not null check (time_accuracy in ('exact', 'about', 'unknown')),
  chart jsonb not null,                           -- see server/src/services/astro/chart.js
  lagna_rashi smallint check (lagna_rashi between 0 and 11),   -- null when the birth time is unknown
  moon_rashi smallint not null check (moon_rashi between 0 and 11),
  moon_nakshatra smallint not null check (moon_nakshatra between 0 and 26),
  terms_version text not null,
  terms_accepted_at timestamptz not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
drop trigger if exists trg_horoscope_charts_updated on horoscope_charts;
create trigger trg_horoscope_charts_updated before update on horoscope_charts
  for each row execute function set_updated_at();

-- How many times this account has saved a chart (first save + corrections). Kept when the chart is deleted, so
-- delete + re-create cannot get around the correction limit. Not birth data.
alter table users add column if not exists horoscope_saves int not null default 0;

insert into app_settings (key, value) values ('horoscope_enabled', 'false') on conflict (key) do nothing;
insert into app_settings (key, value) values ('horoscope_max_edits', '3') on conflict (key) do nothing;

-- Save (create or replace) the user's chart. Allowed saves = 1 + horoscope_max_edits per account.
create or replace function save_horoscope_chart(p_user uuid, p_chart jsonb, p_time_accuracy text,
  p_lagna_rashi smallint, p_moon_rashi smallint, p_moon_nakshatra smallint, p_engine_version int, p_terms_version text)
returns jsonb language plpgsql as $$
declare v_saves int; v_max int := setting_int('horoscope_max_edits', 3);
begin
  select horoscope_saves into v_saves from users where id = p_user and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if v_saves >= 1 + v_max then raise exception 'HOROSCOPE_EDIT_LIMIT'; end if;
  insert into horoscope_charts (user_id, engine_version, time_accuracy, chart, lagna_rashi, moon_rashi, moon_nakshatra,
                                terms_version, terms_accepted_at)
  values (p_user, p_engine_version, p_time_accuracy, p_chart, p_lagna_rashi, p_moon_rashi, p_moon_nakshatra,
          p_terms_version, now())
  on conflict (user_id) do update
    set engine_version = excluded.engine_version, time_accuracy = excluded.time_accuracy, chart = excluded.chart,
        lagna_rashi = excluded.lagna_rashi, moon_rashi = excluded.moon_rashi,
        moon_nakshatra = excluded.moon_nakshatra, terms_version = excluded.terms_version,
        terms_accepted_at = excluded.terms_accepted_at;
  update users set horoscope_saves = v_saves + 1 where id = p_user;
  return jsonb_build_object('saves', v_saves + 1, 'edits_left', greatest(1 + v_max - (v_saves + 1), 0));
end $$;

-- On account deletion (users.deleted_at set) the chart goes too.
create or replace function drop_horoscope_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from horoscope_charts where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_horoscope on users;
create trigger trg_users_drop_horoscope after update of deleted_at on users
  for each row execute function drop_horoscope_on_delete();

-- ---------------------------------------------------------------------------
-- RLS on (service role only; the API does every read and write).
-- ---------------------------------------------------------------------------
alter table places enable row level security;
alter table horoscope_charts enable row level security;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on places, horoscope_charts from anon, authenticated;
    revoke execute on function search_places(text, text, int),
      save_horoscope_chart(uuid, jsonb, text, smallint, smallint, smallint, int, text)
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on places, horoscope_charts to service_role;
    grant execute on function search_places(text, text, int),
      save_horoscope_chart(uuid, jsonb, text, smallint, smallint, smallint, int, text)
      to service_role;
  end if;
end $$;
