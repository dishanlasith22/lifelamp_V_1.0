-- 0042: A user can pick several life situations (e.g. studying + working + homemaker). Idempotent.
--   users.life_situations  every situation picked, in list order (the profile page and the chat use all of them)
--   users.life_situation   the main one, set by the server: 'studying_and_working' when both are picked, else the first
-- DECISION: the plan template and situation-specific articles need ONE situation, so they keep using the main one.
-- Audience rules (which categories are recommended / hidden) match any picked situation.

alter table users add column if not exists life_situations text[];

-- Keeps the two columns together: an older write of life_situation alone still works, and clearing it
-- (account deletion) clears the list too.
create or replace function users_life_situations_sync() returns trigger language plpgsql as $$
begin
  if new.life_situation is null then
    new.life_situations := null;
  elsif coalesce(cardinality(new.life_situations), 0) = 0
     or (tg_op = 'UPDATE' and new.life_situation is distinct from old.life_situation
         and new.life_situations is not distinct from old.life_situations) then
    new.life_situations := case when new.life_situation = 'studying_and_working'
                                then array['studying', 'working'] else array[new.life_situation] end;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_life_situations on users;
create trigger trg_users_life_situations before insert or update of life_situation, life_situations on users
  for each row execute function users_life_situations_sync();

-- People who already chose one.
update users
   set life_situations = case when life_situation = 'studying_and_working'
                              then array['studying', 'working'] else array[life_situation] end
 where life_situation is not null and life_situations is null;

-- Same as 0002, but a rule matches any picked situation. When equal rules disagree (one situation recommends a
-- category, another hides it), the friendlier one wins.
create or replace function user_category_modes(p_user_id uuid)
returns table (category_id uuid, mode text)
language sql stable as $$
  with u as (
    select u.age_group_id, array_append(coalesce(u.life_situations, '{}'), u.life_situation) as situations,
           array_remove(array[u.study_field_id, u.work_field_id, sf.parent_id, wf.parent_id], null) as field_ids
    from users u
    left join fields sf on sf.id = u.study_field_id
    left join fields wf on wf.id = u.work_field_id
    where u.id = p_user_id
  )
  select c.id,
         coalesce((
           select r.mode from category_audience_rules r, u
           where r.category_id = c.id
             and (r.age_group_id is null or r.age_group_id = u.age_group_id)
             and (r.life_situation is null or r.life_situation = any (u.situations))
             and (r.field_id is null or r.field_id = any (u.field_ids))
           order by r.priority desc,
                    ((r.age_group_id is not null)::int + (r.life_situation is not null)::int
                     + (r.field_id is not null)::int) desc,
                    array_position(array['recommended', 'available', 'hidden'], r.mode)
           limit 1
         ), 'available')
  from life_categories c
  where c.active and c.deleted_at is null;
$$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function user_category_modes(uuid) from public, anon, authenticated;
    revoke execute on function users_life_situations_sync() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function user_category_modes(uuid) to service_role;
    grant execute on function users_life_situations_sync() to service_role;
  end if;
end $$;
