-- 0032: every life category is free for everyone, with no limit (admin decision, Dec 2026).
-- No free slot limit, no paid extra categories, no weekly charge for categories. Existing paid or paused
-- categories become free and active, so weekly billing (bill_week, 0007) has nothing left to charge.
-- The 0.9 Pi lifetime unlock (0030) now adds unlimited articles only.
-- Hidden categories (audience rules) still cannot be added; personal_growth stays always on.

delete from app_settings where key = 'free_category_limit';

update user_categories set slot_source = 'free', status = 'active'
 where removed_at is null and (slot_source = 'paid' or status = 'paused');

create or replace function add_user_category(p_user_id uuid, p_category_id uuid, p_allow_paid boolean default false)
returns user_categories
language plpgsql as $$
declare
  v_cat life_categories;
  v_mode text;
  v_row user_categories;
begin
  perform 1 from users where id = p_user_id and deleted_at is null for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;

  select * into v_cat from life_categories where id = p_category_id and active and deleted_at is null;
  if not found then raise exception 'CATEGORY_NOT_FOUND'; end if;

  if exists (select 1 from user_categories
              where user_id = p_user_id and category_id = p_category_id and removed_at is null) then
    raise exception 'CATEGORY_ALREADY_ADDED';
  end if;

  if not v_cat.is_free_always then
    select m.mode into v_mode from user_category_modes(p_user_id) m where m.category_id = p_category_id;
    if v_mode = 'hidden' then raise exception 'CATEGORY_HIDDEN'; end if;
  end if;

  -- p_allow_paid is ignored (kept so older callers still work): every category is free.
  insert into user_categories (user_id, category_id, slot_source)
  values (p_user_id, p_category_id, case when v_cat.is_free_always then 'always_free' else 'free' end)
  returning * into v_row;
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
end $$;
