-- 0028: My Stars trait QR (admin decision, Dec 2026).
-- A user shows a QR of their natural traits (like a certificate at a job application). The QR holds an encrypted
-- payload (AES-256-GCM, key on the server only): the share id, the birth date the owner typed for this QR, and the
-- trait ratings as numbers (trait code → rating 1..5, see server/src/services/astro/traitCodes.js). Other scanners
-- see only random-looking text. Only the LifeLamp user the owner named can read it, and only while signed in.
-- PRIVACY: this table never holds the birth date or the ratings (they live only inside the QR the owner keeps);
-- it is the owner's history: who it was made for, when, until when, how often it was read. Owner-only; deleted
-- with either account. A deleted or changed chart makes its QRs stop working (they show old traits).

create table if not exists trait_qr_shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete cascade,
  recipient_id uuid not null references users(id) on delete cascade,
  chart_saved_at timestamptz not null,            -- horoscope_charts.updated_at when the QR was made
  trait_count smallint not null,
  rules_version int not null,                     -- TRAITS_VERSION of the ratings in the QR
  expires_at timestamptz not null,
  revoked_at timestamptz,                         -- cancelled by the owner, or the chart was deleted
  read_count int not null default 0,
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  check (owner_id <> recipient_id)
);
create index if not exists trait_qr_shares_owner on trait_qr_shares (owner_id, created_at desc);
create index if not exists trait_qr_shares_recipient on trait_qr_shares (recipient_id);
alter table trait_qr_shares enable row level security;   -- no policies: service role only

insert into app_settings (key, value) values
  ('trait_qr_days', '30'::jsonb),
  ('trait_qr_per_day', '10'::jsonb)
on conflict (key) do nothing;

-- Read a QR (the payload was already decrypted by the server). Checks and counts the read in one statement.
-- Returns {status, ...}: not_found | not_for_you | revoked | expired | outdated | owner_gone | ok.
create or replace function read_trait_qr(p_share uuid, p_reader uuid)
returns jsonb language plpgsql as $$
declare s trait_qr_shares; v_owner users; v_chart timestamptz;
begin
  select * into s from trait_qr_shares where id = p_share;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if s.recipient_id <> p_reader then return jsonb_build_object('status', 'not_for_you'); end if;
  if s.revoked_at is not null then return jsonb_build_object('status', 'revoked'); end if;
  if s.expires_at <= now() then return jsonb_build_object('status', 'expired'); end if;
  select * into v_owner from users where id = s.owner_id;
  if v_owner.id is null or v_owner.deleted_at is not null or v_owner.status <> 'active' then
    return jsonb_build_object('status', 'owner_gone');
  end if;
  select updated_at into v_chart from horoscope_charts where user_id = s.owner_id;
  if v_chart is null or v_chart <> s.chart_saved_at then return jsonb_build_object('status', 'outdated'); end if;
  update trait_qr_shares set read_count = read_count + 1, last_read_at = now() where id = p_share;
  return jsonb_build_object(
    'status', 'ok',
    'owner_username', v_owner.pi_username::text,
    'created_at', s.created_at,
    'expires_at', s.expires_at);
end $$;

-- Deleting the chart cancels its QRs.
create or replace function revoke_trait_qr_with_chart() returns trigger
language plpgsql as $$
begin
  update trait_qr_shares set revoked_at = now() where owner_id = old.user_id and revoked_at is null;
  return old;
end $$;
drop trigger if exists trg_horoscope_charts_revoke_qr on horoscope_charts;
create trigger trg_horoscope_charts_revoke_qr after delete on horoscope_charts
  for each row execute function revoke_trait_qr_with_chart();

-- Account deletion (users.deleted_at set): the QR history goes, both as owner and as recipient.
create or replace function drop_trait_qr_on_delete() returns trigger
language plpgsql as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from trait_qr_shares where owner_id = new.id or recipient_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_users_drop_trait_qr on users;
create trigger trg_users_drop_trait_qr after update of deleted_at on users
  for each row execute function drop_trait_qr_on_delete();

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on trait_qr_shares from anon, authenticated;
    revoke execute on function read_trait_qr(uuid, uuid), revoke_trait_qr_with_chart(), drop_trait_qr_on_delete()
      from public, anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on trait_qr_shares to service_role;
    grant execute on function read_trait_qr(uuid, uuid) to service_role;
  end if;
end $$;
