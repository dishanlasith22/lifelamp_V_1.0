-- Run ONCE, by hand, in the Supabase SQL editor, after migration 0038 and just before the admin turns Mainnet
-- payments on. Not a migration. It touches Mainnet accounts only (every account made before 0038 is one);
-- accounts of the Testnet site keep their test points.
-- Everything bought or given while testing goes back to zero:
--   * every wallet balance → 0 (one 'admin_adjust' ledger row explains it), wallet totals → 0
--   * lifetime feed unlocks → removed
--   * Testnet and dev payments → deleted (so "Pi received" counts real Pi only)
-- Accounts, categories, chats, charts, articles and reading progress are kept.
-- It stops and changes nothing if a payment that is not a Testnet / dev one exists: never run it after launch.
-- It cannot be undone: make a database backup first.
do $$
declare
  v_wallets int;
  v_points bigint;
  v_unlocks int;
  v_payments int;
begin
  lock table pi_u2a_transactions, point_wallets in share row exclusive mode;

  if exists (select 1 from pi_u2a_transactions
              where user_id in (select id from users where network = 'mainnet')
                and pi_payment_id not like 'dev-%'
                and coalesce(raw_payment->>'network', '') not ilike '%testnet%') then
    raise exception 'MAINNET_PAYMENT_FOUND: a real payment exists, nothing was reset';
  end if;

  select count(*), coalesce(sum(balance), 0) into v_wallets, v_points from point_wallets
   where balance > 0 and user_id in (select id from users where network = 'mainnet');

  insert into points_ledger (user_id, delta, reason, ref_type, ref_id, balance_after, idempotency_key)
  select user_id, -balance::int, 'admin_adjust', 'testnet_reset', null, 0, 'testnet_reset:' || gen_random_uuid()
    from point_wallets
   where balance > 0 and user_id in (select id from users where network = 'mainnet');
  update point_wallets
     set balance = 0, lifetime_topped_up = 0, lifetime_spent = 0, last_topup_at = null, updated_at = now()
   where user_id in (select id from users where network = 'mainnet');

  update users set feed_unlocked_at = null where feed_unlocked_at is not null and network = 'mainnet';
  get diagnostics v_unlocks = row_count;

  delete from pi_u2a_transactions where user_id in (select id from users where network = 'mainnet');
  get diagnostics v_payments = row_count;

  insert into audit_log (action, target_type, metadata)
  values ('points.testnet_reset', 'system', jsonb_build_object(
    'wallets', v_wallets, 'points', v_points, 'unlocks', v_unlocks, 'payments', v_payments));
end $$;

-- What was reset:
select created_at, metadata from audit_log where action = 'points.testnet_reset' order by id desc limit 1;
