-- LifeLamp 0002: profile & category functions (Section 2A).
-- SQL-heavy logic lives in Postgres so limits are atomic (never checked only in Node).

-- Read an integer app setting with a default.
create or replace function setting_int(p_key text, p_default int) returns int
language sql stable as $$
  select coalesce((select (value #>> '{}')::int from app_settings where key = p_key), p_default);
$$;

-- Section 2A.1: never edit the range of a band that users or articles already use.
create or replace function guard_age_group_range() returns trigger
language plpgsql as $$
begin
  if (new.min_age is distinct from old.min_age or new.max_age is distinct from old.max_age)
     and (exists (select 1 from users where age_group_id = old.id)
          or exists (select 1 from articles_library where age_group_id = old.id)) then
    raise exception 'AGE_GROUP_IN_USE' using
      hint = 'Create a new band and deactivate this one instead of editing its range.';
  end if;
  return new;
end $$;
drop trigger if exists trg_age_groups_guard_range on age_groups;
create trigger trg_age_groups_guard_range before update on age_groups
  for each row execute function guard_age_group_range();

-- Audience mode of every active category for one user: recommended | available | hidden.
-- The matching rule with the highest priority wins; ties go to the most specific rule.
-- With no matching rule a category is 'available'.
create or replace function user_category_modes(p_user_id uuid)
returns table (category_id uuid, mode text)
language sql stable as $$
  with u as (
    select u.age_group_id, u.life_situation,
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
             and (r.life_situation is null or r.life_situation = u.life_situation)
             and (r.field_id is null or r.field_id = any (u.field_ids))
           order by r.priority desc,
                    ((r.age_group_id is not null)::int + (r.life_situation is not null)::int
                     + (r.field_id is not null)::int) desc
           limit 1
         ), 'available')
  from life_categories c
  where c.active and c.deleted_at is null;
$$;

-- Number of category changes (adds + removes) a user made in the last 30 days.
-- DECISION: adds within 24h of account creation are the onboarding picks and do not count;
-- otherwise a new user would spend most of the change limit on first setup.
create or replace function user_category_changes_30d(p_user_id uuid)
returns int language sql stable as $$
  select
    (select count(*) from user_categories uc join users u on u.id = uc.user_id
       where uc.user_id = p_user_id and uc.slot_source <> 'always_free'
         and uc.added_at > now() - interval '30 days'
         and uc.added_at > u.created_at + interval '24 hours')::int
  + (select count(*) from user_categories uc
       where uc.user_id = p_user_id and uc.slot_source <> 'always_free'
         and uc.removed_at > now() - interval '30 days')::int;
$$;

-- Atomically add a category for a user.
-- Raises: CATEGORY_NOT_FOUND, CATEGORY_HIDDEN, CATEGORY_ALREADY_ADDED,
--         CATEGORY_LIMIT_REACHED, CATEGORY_CHANGE_LIMIT.
-- M1: only free slots. Paid slots (points per week) are wired in M4.
create or replace function add_user_category(p_user_id uuid, p_category_id uuid)
returns user_categories
language plpgsql as $$
declare
  v_cat life_categories;
  v_used int;
  v_limit int;
  v_mode text;
  v_row user_categories;
begin
  -- Serialize concurrent adds for this user.
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_cat from life_categories
   where id = p_category_id and active and deleted_at is null;
  if not found then raise exception 'CATEGORY_NOT_FOUND'; end if;

  if exists (select 1 from user_categories
              where user_id = p_user_id and category_id = p_category_id and removed_at is null) then
    raise exception 'CATEGORY_ALREADY_ADDED';
  end if;

  if v_cat.is_free_always then
    insert into user_categories (user_id, category_id, slot_source)
    values (p_user_id, p_category_id, 'always_free') returning * into v_row;
    return v_row;
  end if;

  select m.mode into v_mode from user_category_modes(p_user_id) m where m.category_id = p_category_id;
  if v_mode = 'hidden' then raise exception 'CATEGORY_HIDDEN'; end if;

  if user_category_changes_30d(p_user_id) >= setting_int('category_change_limit_per_30d', 4) then
    raise exception 'CATEGORY_CHANGE_LIMIT';
  end if;

  select count(*) into v_used from user_categories
   where user_id = p_user_id and removed_at is null and slot_source = 'free';
  v_limit := setting_int('free_category_limit', 3);
  if v_used >= v_limit then raise exception 'CATEGORY_LIMIT_REACHED'; end if;

  insert into user_categories (user_id, category_id, slot_source)
  values (p_user_id, p_category_id, 'free') returning * into v_row;
  return v_row;
end $$;

-- Atomically remove (soft) a category. The always-free category cannot be removed.
create or replace function remove_user_category(p_user_id uuid, p_category_id uuid)
returns void
language plpgsql as $$
declare v_row user_categories;
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_row from user_categories
   where user_id = p_user_id and category_id = p_category_id and removed_at is null;
  if not found then raise exception 'CATEGORY_NOT_ADDED'; end if;
  if v_row.slot_source = 'always_free' then raise exception 'CATEGORY_ALWAYS_ON'; end if;

  if user_category_changes_30d(p_user_id) >= setting_int('category_change_limit_per_30d', 4) then
    raise exception 'CATEGORY_CHANGE_LIMIT';
  end if;

  update user_categories set removed_at = now()
   where user_id = p_user_id and category_id = p_category_id and removed_at is null;
end $$;

-- Slot usage summary for GET /me/categories.
create or replace function user_category_usage(p_user_id uuid)
returns table (used int, free_limit int, paid_slots int, changes_left int)
language sql stable as $$
  select
    (select count(*) from user_categories
       where user_id = p_user_id and removed_at is null and slot_source = 'free')::int,
    setting_int('free_category_limit', 3),
    (select count(*) from user_categories
       where user_id = p_user_id and removed_at is null and slot_source = 'paid')::int,
    greatest(0, setting_int('category_change_limit_per_30d', 4) - user_category_changes_30d(p_user_id));
$$;

-- Lock these functions away from the anon/authenticated roles (Supabase); the API uses the service role.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function add_user_category(uuid, uuid) from public, anon, authenticated;
    revoke execute on function remove_user_category(uuid, uuid) from public, anon, authenticated;
  end if;
end $$;
