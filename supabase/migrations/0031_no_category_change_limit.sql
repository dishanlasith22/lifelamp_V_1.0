-- 0031: no monthly limit on category changes (admin decision, Dec 2026).
-- Users may add and remove life categories as often as they like. The free slot limit and the weekly charge for
-- extra categories (0007) stay; unlocked accounts (0030) still get every category free.
-- The setting category_change_limit_per_30d is removed; user_category_changes_30d stays (unused) so older
-- functions that call it keep compiling.

delete from app_settings where key = 'category_change_limit_per_30d';

create or replace function add_user_category(p_user_id uuid, p_category_id uuid, p_allow_paid boolean default false)
returns user_categories
language plpgsql as $$
declare
  v_cat life_categories;
  v_used int;
  v_mode text;
  v_tz text;
  v_unlocked boolean;
  v_week date;
  v_row user_categories;
begin
  select timezone, feed_unlocked_at is not null into v_tz, v_unlocked
    from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_cat from life_categories where id = p_category_id and active and deleted_at is null;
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

  if v_unlocked then
    insert into user_categories (user_id, category_id, slot_source)
    values (p_user_id, p_category_id, 'free') returning * into v_row;
    return v_row;
  end if;

  select count(*) into v_used from user_categories
   where user_id = p_user_id and removed_at is null and slot_source = 'free';
  if v_used < setting_int('free_category_limit', 3) then
    insert into user_categories (user_id, category_id, slot_source)
    values (p_user_id, p_category_id, 'free') returning * into v_row;
    return v_row;
  end if;

  if not p_allow_paid then raise exception 'CATEGORY_LIMIT_REACHED'; end if;

  v_week := user_week_start(v_tz);
  perform charge_points(p_user_id, extra_category_week_cost(), 'extra_category_week', 'category',
                        p_category_id::text, category_week_key(p_user_id, v_week, p_category_id));
  insert into user_categories (user_id, category_id, slot_source)
  values (p_user_id, p_category_id, 'paid') returning * into v_row;
  return v_row;
end $$;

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

  update user_categories set removed_at = now()
   where user_id = p_user_id and category_id = p_category_id and removed_at is null;

  if v_row.slot_source = 'free' then
    update user_categories set slot_source = 'free', status = 'active'
     where (user_id, category_id, added_at) in (
       select user_id, category_id, added_at from user_categories
        where user_id = p_user_id and removed_at is null and slot_source = 'paid'
        order by added_at limit 1);
  end if;
end $$;
