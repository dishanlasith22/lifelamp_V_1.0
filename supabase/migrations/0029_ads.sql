-- 0029: user ads in the article feed (admin decision, Dec 2026).
-- Any active user can post an image or short video ad in one life category. An admin approves it before anyone
-- sees it. It is shown to users who have that category, in the advertiser's own country, once per user, after
-- every `ad_every_n_articles` delivered articles. The advertiser pays points per view (`points_per_1000` views,
-- frozen when the ad is sent for review) up to the budget they set, until the end date. Points stay closed-loop
-- (guardrail 10): they are spent inside LifeLamp only.
-- DECISION: no links or contact details in ads (refused at submit, like goods posts); the reader sees the
-- advertiser's Pi username for accountability.
-- DECISION: ad reports live in ad_reports (not the shared reports table): enough reports send the ad back to review.

create table if not exists ads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  title text not null check (char_length(title) between 1 and 80),
  body text check (char_length(body) <= 300),
  media_path text,                                -- private bucket 'ad-media', served via signed URLs
  media_type text,                                -- image/jpeg, video/mp4, video/webm
  duration_s numeric(5,1),
  category_id uuid not null references life_categories(id),
  country char(2) not null,
  points_per_1000 int not null check (points_per_1000 >= 1),
  budget_points int not null check (budget_points >= 1),
  ends_at timestamptz not null,
  status text not null default 'uploading'
    check (status in ('uploading', 'pending', 'approved', 'rejected', 'paused', 'stopped', 'ended', 'removed')),
  review_note text,                               -- reason given to the owner on reject / remove
  reported boolean not null default false,        -- back in review because of reports
  views int not null default 0,
  points_spent int not null default 0,
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ads_owner on ads (owner_id, created_at desc);
create index if not exists ads_live on ads (country, category_id) where status = 'approved';
create index if not exists ads_status on ads (status, created_at);
drop trigger if exists trg_ads_updated on ads;
create trigger trg_ads_updated before update on ads for each row execute function set_updated_at();

-- One row per (ad, user): the ad was placed in this user's feed after their `slot`-th article (shown once).
create table if not exists ad_views (
  ad_id uuid not null references ads(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  slot int not null,
  assigned_at timestamptz not null default now(),
  viewed_at timestamptz,
  primary key (ad_id, user_id),
  unique (user_id, slot)
);
create index if not exists ad_views_viewed on ad_views (ad_id, viewed_at);

create table if not exists ad_reports (
  ad_id uuid not null references ads(id) on delete cascade,
  reporter_id uuid not null references users(id) on delete cascade,
  reason text not null check (reason in ('prohibited_item', 'scam', 'sexual_content', 'violence', 'spam', 'other')),
  created_at timestamptz not null default now(),
  primary key (ad_id, reporter_id)
);

alter table ads enable row level security;
alter table ad_views enable row level security;
alter table ad_reports enable row level security;

insert into app_settings (key, value) values
  ('ad_points_per_1000', '100'::jsonb),
  ('ad_every_n_articles', '10'::jsonb)
on conflict (key) do nothing;

alter table points_ledger drop constraint if exists points_ledger_reason_check;
alter table points_ledger add constraint points_ledger_reason_check check (reason in (
  'topup', 'chat_message', 'voice_transcription', 'extra_category_week', 'match_chat_open', 'goods_search',
  'where_to_find', 'stars_guide', 'ad_views', 'admin_adjust', 'reversal'));

-- Private bucket for ad pictures and videos (only if Supabase Storage exists).
do $$ begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public) values ('ad-media', 'ad-media', false) on conflict (id) do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Place an ad in a user's feed slot (stable: the same slot always returns the same ad). Picks a live ad
-- (approved, not past its end, budget left, owner has points) in one of the user's active categories, in
-- the user's country, not the user's own, not blocked either way, never shown to this user before.
-- Fairest first: the smallest share of its budget used, then random.
-- ---------------------------------------------------------------------------
create or replace function assign_ad_slot(p_user uuid, p_slot int)
returns uuid language plpgsql as $$
declare v_ad uuid; v_country char(2);
begin
  select ad_id into v_ad from ad_views where user_id = p_user and slot = p_slot;
  if found then return v_ad; end if;
  select country into v_country from users where id = p_user and deleted_at is null;
  if v_country is null then return null; end if;
  select a.id into v_ad
    from ads a
    join point_wallets w on w.user_id = a.owner_id and w.balance > 0
    join users o on o.id = a.owner_id and o.status = 'active' and o.deleted_at is null
   where a.status = 'approved' and a.ends_at > now() and a.points_spent < a.budget_points
     and a.country = v_country and a.owner_id <> p_user
     and exists (select 1 from user_categories uc where uc.user_id = p_user and uc.category_id = a.category_id
                    and uc.removed_at is null and uc.status = 'active')
     and not exists (select 1 from ad_views v where v.ad_id = a.id and v.user_id = p_user)
     and not exists (select 1 from user_blocks b where (b.blocker_id = p_user and b.blocked_id = a.owner_id)
                                                  or (b.blocker_id = a.owner_id and b.blocked_id = p_user))
   order by a.points_spent::numeric / a.budget_points, random()
   limit 1;
  if v_ad is null then return null; end if;
  insert into ad_views (ad_id, user_id, slot) values (v_ad, p_user, p_slot) on conflict do nothing;
  select ad_id into v_ad from ad_views where user_id = p_user and slot = p_slot;
  return v_ad;
end $$;

-- ---------------------------------------------------------------------------
-- A placed ad was seen (on screen). Counted once per user. Points due = floor(views × rate / 1000), capped by
-- the budget; what the wallet cannot cover is charged on later views (the ad is not placed while the wallet
-- is empty). Budget used up → 'ended'. Returns {counted, views, points_spent, status}.
-- ---------------------------------------------------------------------------
create or replace function record_ad_view(p_ad uuid, p_user uuid)
returns jsonb language plpgsql as $$
declare a ads; v_due int; v_balance bigint; v_take int;
begin
  update ad_views set viewed_at = now() where ad_id = p_ad and user_id = p_user and viewed_at is null;
  if not found then return jsonb_build_object('counted', false); end if;
  select * into a from ads where id = p_ad for update;
  a.views := a.views + 1;
  v_due := least((a.views::bigint * a.points_per_1000 / 1000)::int, a.budget_points) - a.points_spent;
  if v_due > 0 then
    select balance into v_balance from point_wallets where user_id = a.owner_id for update;
    v_take := least(v_due, coalesce(v_balance, 0))::int;
    if v_take > 0 then
      perform charge_points(a.owner_id, v_take, 'ad_views', 'ad', a.id::text,
                            'ad:' || a.id::text || ':' || (a.points_spent + v_take)::text);
      a.points_spent := a.points_spent + v_take;
    end if;
    if v_take < v_due then
      -- At most one "out of points" notice per ad per day.
      insert into notifications (user_id, type, payload)
      select a.owner_id, 'ad_no_points', jsonb_build_object('adId', a.id, 'title', a.title)
       where not exists (select 1 from notifications n where n.user_id = a.owner_id and n.type = 'ad_no_points'
                            and n.payload ->> 'adId' = a.id::text and n.created_at > now() - interval '1 day');
    end if;
  end if;
  if a.points_spent >= a.budget_points and a.status = 'approved' then
    a.status := 'ended';
    insert into notifications (user_id, type, payload)
    values (a.owner_id, 'ad_ended', jsonb_build_object('adId', a.id, 'title', a.title, 'reason', 'budget'));
  end if;
  update ads set views = a.views, points_spent = a.points_spent, status = a.status where id = p_ad;
  return jsonb_build_object('counted', true, 'views', a.views, 'points_spent', a.points_spent, 'status', a.status);
end $$;

-- Report an ad: distinct reporters ≥ report_suspend_threshold (or any sexual_content report) → back to review.
create or replace function report_ad(p_ad uuid, p_user uuid, p_reason text)
returns jsonb language plpgsql as $$
declare v_count int; v_back boolean := false; v_status text;
begin
  select status into v_status from ads where id = p_ad;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  insert into ad_reports (ad_id, reporter_id, reason) values (p_ad, p_user, p_reason) on conflict do nothing;
  select count(*) into v_count from ad_reports where ad_id = p_ad;
  if v_status in ('approved', 'paused')
     and (p_reason = 'sexual_content' or v_count >= setting_int('report_suspend_threshold', 3)) then
    update ads set status = 'pending', reported = true where id = p_ad;
    v_back := true;
  end if;
  return jsonb_build_object('reports', v_count, 'back_to_review', v_back);
end $$;

-- Hourly: approved / paused ads past their end date → 'ended' (owner notified).
create or replace function end_expired_ads()
returns int language plpgsql as $$
declare v_n int;
begin
  with done as (
    update ads set status = 'ended' where status in ('approved', 'paused') and ends_at <= now()
    returning id, owner_id, title)
  insert into notifications (user_id, type, payload)
  select owner_id, 'ad_ended', jsonb_build_object('adId', id, 'title', title, 'reason', 'end_date') from done;
  get diagnostics v_n = row_count;
  -- Video ads never uploaded within a day are dropped.
  delete from ads where status = 'uploading' and created_at < now() - interval '1 day';
  return v_n;
end $$;

-- Admin summary: counts by status, views and points (all time, 7 / 30 days by ledger).
create or replace function admin_ads_summary()
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from ads group by status) s), '{}'::jsonb),
    'views', coalesce((select sum(views) from ads), 0),
    'views_7d', (select count(*) from ad_views where viewed_at > now() - interval '7 days'),
    'views_30d', (select count(*) from ad_views where viewed_at > now() - interval '30 days'),
    'points', coalesce((select sum(points_spent) from ads), 0),
    'points_7d', coalesce((select -sum(delta) from points_ledger where reason = 'ad_views' and created_at > now() - interval '7 days'), 0),
    'points_30d', coalesce((select -sum(delta) from points_ledger where reason = 'ad_views' and created_at > now() - interval '30 days'), 0),
    'advertisers', (select count(distinct owner_id) from ads where status <> 'uploading'));
$$;

-- Account deletion (users.deleted_at set): the user's ads, their ad views and reports go.
-- (The service removes the ad media from storage first.)
create or replace function drop_ads_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from ads where owner_id = new.id;
    delete from ad_views where user_id = new.id;
    delete from ad_reports where reporter_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_ads on users;
create trigger trg_users_drop_ads after update of deleted_at on users
  for each row execute function drop_ads_on_delete();

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on ads, ad_views, ad_reports from anon, authenticated;
    revoke execute on function assign_ad_slot(uuid, int), record_ad_view(uuid, uuid), report_ad(uuid, uuid, text),
      end_expired_ads(), admin_ads_summary(), drop_ads_on_delete() from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on ads, ad_views, ad_reports to service_role;
    grant execute on function assign_ad_slot(uuid, int), record_ad_view(uuid, uuid), report_ad(uuid, uuid, text),
      end_expired_ads(), admin_ads_summary() to service_role;
  end if;
end $$;
