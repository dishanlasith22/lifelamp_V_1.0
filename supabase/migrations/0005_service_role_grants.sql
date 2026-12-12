-- 0005: explicit grants for the backend's service role.
-- Newer Supabase projects no longer auto-grant Data API access on tables created in SQL,
-- which shows up as "permission denied for table ...". The Node API uses the service role
-- (bypasses RLS); anon/authenticated get NO table grants here (default deny, guardrail 8).
-- Skipped when the role does not exist (local PGlite tests).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all privileges on all tables in schema public to service_role;
    grant all privileges on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
    alter default privileges in schema public grant all on tables to service_role;
    alter default privileges in schema public grant all on sequences to service_role;
    alter default privileges in schema public grant execute on functions to service_role;
  end if;
end $$;
