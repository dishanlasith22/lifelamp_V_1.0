-- LifeLamp 0003: RLS policies (defence in depth, Section 6.9).
-- The Node API uses the service role (bypasses RLS) and its own JWT. These policies only
-- matter if the anon key is ever used directly: public lookup data and approved articles are
-- readable, and users can read only their own rows. Everything else stays denied.
-- Skipped when the Supabase `auth` schema is absent (e.g. local PGlite tests).

do $$
declare t text;
begin
  if not exists (select 1 from pg_namespace where nspname = 'auth') then
    raise notice 'auth schema not found: skipping RLS policies';
    return;
  end if;

  -- Public lookup tables: read-only for everyone.
  foreach t in array array['languages','countries','regions','age_groups','life_situations','fields',
    'taxonomy_topics','life_categories','category_topics','ai_roles','dimensions','dimension_levels']
  loop
    execute format('drop policy if exists public_read on %I', t);
    execute format('create policy public_read on %I for select using (true)', t);
  end loop;

  drop policy if exists approved_public on articles_library;
  create policy approved_public on articles_library
    for select using (status = 'approved' and deleted_at is null);

  -- Own rows (user_id = auth.uid()).
  foreach t in array array['user_categories','user_growth_keys','user_delivered_articles',
    'user_article_progress','reminders','notifications','chat_sessions','user_plan_nodes',
    'user_dimension_scores','weekly_reflections','point_wallets','points_ledger','weekly_usage',
    'pi_u2a_transactions','physical_intents']
  loop
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I for select using (user_id = auth.uid())', t);
  end loop;

  drop policy if exists own_row on users;
  create policy own_row on users for select using (id = auth.uid());
end $$;
