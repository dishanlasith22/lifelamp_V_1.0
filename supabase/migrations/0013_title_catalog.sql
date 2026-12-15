-- 0013: Title catalog imported from supabase/data/lifelamp_all_categories.txt
-- (CATEGORY → SUB → article titles, English + Sinhala names). Idempotent.
-- DECISION: kept as separate tables (categories / subcategories / article_titles) as requested; they are a
-- planning catalog of titles and are not linked to life_categories / taxonomy_topics / articles_library yet.
-- Rows are loaded by `npm run db:import-titles -w server` (service role, upsert by code / position).

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,                     -- '01' .. '63' from the file
  name_en text not null,
  name_si text,
  sort_order int not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists subcategories (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references categories(id) on delete cascade,
  code text unique not null,                     -- '1.1', '1.2', ... from the file
  name_en text not null,
  name_si text,
  sort_order int not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists subcategories_category_idx on subcategories (category_id, sort_order);

create table if not exists article_titles (
  id uuid primary key default gen_random_uuid(),
  subcategory_id uuid not null references subcategories(id) on delete cascade,
  title text not null,
  sort_order int not null,                       -- position inside the sub category (1-based)
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (subcategory_id, sort_order)
);

do $$
declare t text;
begin
  foreach t in array array['categories','subcategories','article_titles'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop trigger if exists trg_%s_updated_at on %I', t, t);
    execute format('create trigger trg_%s_updated_at before update on %I
                    for each row execute function set_updated_at()', t, t);
  end loop;
  -- Newer Supabase projects do not auto-grant (see 0005). anon/authenticated get nothing (RLS default deny).
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on categories, subcategories, article_titles to service_role;
  end if;
end $$;
