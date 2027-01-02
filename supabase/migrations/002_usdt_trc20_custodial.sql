-- =============================================================================
-- ALRUKN WALLET – USDT TRC20 CUSTODIAL INTEGRATION
-- Migration: 002_usdt_trc20_custodial.sql
-- Database:  Supabase PostgreSQL 15+
-- Precision: NUMERIC(30,6) — strict decimal arithmetic (ZERO floating point)
-- Networks:  TRON Nile Testnet (launch test) & TRON Mainnet (official USDT)
-- Official Mainnet USDT TRC20 Contract: TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t
--
-- IMPORTANT: Review thoroughly and obtain explicit approval before executing
--            on a production Supabase database. No private keys or mnemonics
--            are ever stored in any table.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. admin_settings (global operational controls & custody policy)
-- -----------------------------------------------------------------------------
create table if not exists public.admin_settings (
  id text primary key default 'global',
  usdt_deposits_enabled boolean not null default true,
  usdt_withdrawals_enabled boolean not null default false,
  usdt_internal_transfers_enabled boolean not null default true,
  emergency_withdrawal_stop boolean not null default false,
  withdrawal_mode text not null default 'MANUAL_APPROVAL'
    check (withdrawal_mode in ('MANUAL_APPROVAL', 'AUTO')),
  kyc_required_for_withdrawal boolean not null default true,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. crypto_network_settings (TRON network parameters, contracts, limits, fees)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_network_settings (
  id uuid primary key default gen_random_uuid(),
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  token_contract_address text not null,
  decimals smallint not null default 6 check (decimals = 6),
  trongrid_base_url text not null,
  tronscan_base_url text not null,
  is_active boolean not null default false,
  deposits_enabled boolean not null default true,
  withdrawals_enabled boolean not null default false,
  required_confirmations integer not null default 19 check (required_confirmations >= 1 and required_confirmations <= 100),
  min_deposit_amount numeric(30,6) not null default 1.000000 check (min_deposit_amount >= 0),
  min_withdrawal_amount numeric(30,6) not null default 5.000000 check (min_withdrawal_amount > 0),
  max_withdrawal_amount numeric(30,6) not null default 10000.000000 check (max_withdrawal_amount >= min_withdrawal_amount),
  daily_withdrawal_limit numeric(30,6) not null default 25000.000000 check (daily_withdrawal_limit >= max_withdrawal_amount),
  max_daily_withdrawal_count integer not null default 10 check (max_daily_withdrawal_count >= 1),
  network_fee_usdt numeric(30,6) not null default 1.000000 check (network_fee_usdt >= 0),
  service_fee_usdt numeric(30,6) not null default 0.500000 check (service_fee_usdt >= 0),
  service_fee_bps integer not null default 0 check (service_fee_bps >= 0 and service_fee_bps <= 1000),
  hot_wallet_address text,
  last_scanned_block bigint not null default 0 check (last_scanned_block >= 0),
  last_scanned_timestamp_ms bigint not null default 0 check (last_scanned_timestamp_ms >= 0),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (asset_code, network_code)
);

-- Seed Nile Testnet (active default for testing) and Mainnet (disabled until audit)
insert into public.crypto_network_settings (
  asset_code, network_code, token_contract_address, trongrid_base_url, tronscan_base_url, is_active, withdrawals_enabled
) values
  ('USDT', 'TRON_NILE', 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf', 'https://nile.trongrid.io', 'https://nile.tronscan.org', true, false),
  ('USDT', 'TRON_MAINNET', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'https://api.trongrid.io', 'https://tronscan.org', false, false)
on conflict (asset_code, network_code) do nothing;

insert into public.admin_settings (id) values ('global')
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 3. usdt_accounts (one account per user per asset & network; NO negative balance)
-- -----------------------------------------------------------------------------
create table if not exists public.usdt_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  asset_code text not null default 'USDT',
  network_code text not null default 'TRON_MAINNET'
    check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  available_balance numeric(30,6) not null default 0.000000
    check (available_balance >= 0),
  locked_balance numeric(30,6) not null default 0.000000
    check (locked_balance >= 0),
  total_balance numeric(30,6) generated always as (available_balance + locked_balance) stored,
  account_status text not null default 'ACTIVE'
    check (account_status in ('ACTIVE', 'FROZEN', 'RESTRICTED', 'CLOSED')),
  derivation_index bigint,
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, asset_code, network_code)
);

create index if not exists idx_usdt_accounts_user
  on public.usdt_accounts(user_id);

-- -----------------------------------------------------------------------------
-- 4. deposit_addresses (unique immutable TRC20 address per user; NO private keys!)
-- -----------------------------------------------------------------------------
create table if not exists public.deposit_addresses (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.usdt_accounts(id) on delete restrict,
  user_id text not null,
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  address text not null check (address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'),
  address_hex text not null check (address_hex ~ '^41[0-9a-fA-F]{40}$'),
  derivation_reference text not null,
  derivation_index bigint not null check (derivation_index >= 0),
  custody_provider text not null default 'HD_XPUB'
    check (custody_provider in ('HD_XPUB', 'HD_MNEMONIC_ENV', 'HSM', 'MPC', 'FIREBLOCKS', 'BITGO')),
  last_scanned_timestamp_ms bigint not null default 0 check (last_scanned_timestamp_ms >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (network_code, address),
  unique (user_id, asset_code, network_code),
  unique (network_code, derivation_index)
);

create index if not exists idx_deposit_addresses_addr
  on public.deposit_addresses(network_code, address);

-- -----------------------------------------------------------------------------
-- 5. ledger_accounts (Double-Entry Chart of Accounts)
-- -----------------------------------------------------------------------------
create table if not exists public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  account_code text not null unique,
  account_type text not null
    check (account_type in ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
  owner_user_id text,
  asset_code text not null default 'USDT',
  network_code text check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  description text not null,
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

insert into public.ledger_accounts (account_code, account_type, asset_code, description, is_system) values
  ('SYS:ASSET:TRON_HOT_WALLET', 'ASSET', 'USDT', 'On-chain TRON hot/omnibus custody USDT balance', true),
  ('SYS:ASSET:TRON_TREASURY_COLD', 'ASSET', 'USDT', 'On-chain TRON cold storage reserve USDT', true),
  ('SYS:LIABILITY:USER_AVAILABLE_CLEARING', 'LIABILITY', 'USDT', 'Aggregate user available USDT clearing liability', true),
  ('SYS:LIABILITY:USER_LOCKED_WITHDRAWAL', 'LIABILITY', 'USDT', 'Aggregate user locked USDT awaiting withdrawal settlement', true),
  ('SYS:REVENUE:USDT_SERVICE_FEES', 'REVENUE', 'USDT', 'RUKN USDT withdrawal service fee revenue', true),
  ('SYS:EXPENSE:TRON_NETWORK_FEES', 'EXPENSE', 'USDT', 'Collected/settled TRON network energy & bandwidth fee offset', true)
on conflict (account_code) do nothing;

-- -----------------------------------------------------------------------------
-- 6. ledger_entries (IMMUTABLE Double-Entry Journal — source of accounting truth)
-- -----------------------------------------------------------------------------
create table if not exists public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null,
  reference_id text not null,
  tx_type text not null check (tx_type in (
    'DEPOSIT_CREDIT',
    'WITHDRAWAL_LOCK',
    'WITHDRAWAL_SETTLE',
    'WITHDRAWAL_REFUND',
    'INTERNAL_TRANSFER',
    'FEE_CAPTURE',
    'ADMIN_ADJUSTMENT'
  )),
  ledger_account_code text not null references public.ledger_accounts(account_code),
  user_id text,
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  direction text not null check (direction in ('DEBIT', 'CREDIT')),
  amount numeric(30,6) not null check (amount > 0),
  balance_after numeric(30,6) not null check (balance_after >= 0),
  idempotency_key text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (idempotency_key, ledger_account_code, direction)
);

create index if not exists idx_ledger_entries_journal
  on public.ledger_entries(journal_id);
create index if not exists idx_ledger_entries_user_created
  on public.ledger_entries(user_id, created_at desc);

-- Immutability trigger: forbid UPDATE and DELETE on ledger_entries
create or replace function public.prevent_ledger_entry_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'ledger_entries is immutable — reverse entries instead of modifying or deleting';
end;
$$;

drop trigger if exists trg_ledger_entries_no_update on public.ledger_entries;
create trigger trg_ledger_entries_no_update
  before update or delete on public.ledger_entries
  for each row execute function public.prevent_ledger_entry_mutation();

-- -----------------------------------------------------------------------------
-- 7. crypto_transactions (Unified activity stream across deposits/withdrawals/internal)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_transactions (
  id uuid primary key default gen_random_uuid(),
  reference_number text not null unique,
  idempotency_key text not null unique,
  user_id text not null,
  counterparty_user_id text,
  tx_type text not null check (tx_type in ('DEPOSIT', 'WITHDRAWAL', 'INTERNAL_SENT', 'INTERNAL_RECEIVED')),
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  amount numeric(30,6) not null check (amount > 0),
  network_fee numeric(30,6) not null default 0.000000 check (network_fee >= 0),
  service_fee numeric(30,6) not null default 0.000000 check (service_fee >= 0),
  total_amount numeric(30,6) not null check (total_amount >= amount),
  status text not null check (status in (
    'PENDING', 'APPROVED', 'PROCESSING', 'BROADCASTED', 'CONFIRMING',
    'COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'
  )),
  from_address text,
  to_address text,
  tx_hash text,
  block_number bigint,
  confirmations integer not null default 0 check (confirmations >= 0),
  note text,
  failure_reason text,
  journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_crypto_tx_user_created
  on public.crypto_transactions(user_id, created_at desc);
create index if not exists idx_crypto_tx_hash
  on public.crypto_transactions(network_code, tx_hash) where tx_hash is not null;
create index if not exists idx_crypto_tx_status
  on public.crypto_transactions(status, created_at desc);

-- -----------------------------------------------------------------------------
-- 8. crypto_deposits (unique on-chain deposit deduplication by network + tx_hash)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_deposits (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.usdt_accounts(id),
  user_id text not null,
  deposit_address_id uuid not null references public.deposit_addresses(id),
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  token_contract_address text not null,
  tx_hash text not null,
  from_address text not null,
  to_address text not null,
  amount numeric(30,6) not null check (amount > 0),
  block_number bigint not null check (block_number >= 0),
  block_timestamp_ms bigint not null check (block_timestamp_ms >= 0),
  confirmations integer not null default 0 check (confirmations >= 0),
  required_confirmations integer not null default 19 check (required_confirmations >= 1),
  status text not null default 'CONFIRMING'
    check (status in ('PENDING', 'CONFIRMING', 'COMPLETED', 'FAILED')),
  credited_at timestamptz,
  journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (network_code, tx_hash, to_address)
);

-- -----------------------------------------------------------------------------
-- 9. crypto_withdrawals (9-state withdrawal lifecycle with idempotency & address lock)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_withdrawals (
  id uuid primary key default gen_random_uuid(),
  reference_number text not null unique,
  idempotency_key text not null unique,
  account_id uuid not null references public.usdt_accounts(id),
  user_id text not null,
  asset_code text not null default 'USDT',
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  destination_address text not null check (destination_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'),
  address_locked boolean not null default false,
  amount numeric(30,6) not null check (amount > 0),
  network_fee numeric(30,6) not null default 0.000000 check (network_fee >= 0),
  service_fee numeric(30,6) not null default 0.000000 check (service_fee >= 0),
  total_debit numeric(30,6) generated always as (amount + network_fee + service_fee) stored,
  status text not null default 'PENDING' check (status in (
    'PENDING', 'APPROVED', 'PROCESSING', 'BROADCASTED', 'CONFIRMING',
    'COMPLETED', 'FAILED', 'REJECTED', 'CANCELLED'
  )),
  tx_hash text unique,
  block_number bigint,
  confirmations integer not null default 0 check (confirmations >= 0),
  approved_by text,
  approved_at timestamptz,
  rejected_by text,
  rejected_reason text,
  broadcasted_at timestamptz,
  completed_at timestamptz,
  failed_at timestamptz,
  failure_reason text,
  lock_journal_id uuid,
  settle_journal_id uuid,
  refund_journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent modifying destination_address once approved/locked
create or replace function public.prevent_locked_withdrawal_addr_change()
returns trigger language plpgsql as $$
begin
  if (old.address_locked or old.status in ('APPROVED', 'PROCESSING', 'BROADCASTED', 'CONFIRMING', 'COMPLETED'))
     and new.destination_address <> old.destination_address then
    raise exception 'Cannot modify destination_address after withdrawal approval';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_withdrawal_addr_lock on public.crypto_withdrawals;
create trigger trg_withdrawal_addr_lock
  before update on public.crypto_withdrawals
  for each row execute function public.prevent_locked_withdrawal_addr_change();

-- -----------------------------------------------------------------------------
-- 10. crypto_provider_events (raw external events & cursor audits, deduplicated)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null,
  network_code text not null check (network_code in ('TRON_MAINNET', 'TRON_NILE')),
  external_event_id text not null,
  event_type text not null,
  tx_hash text,
  verified_on_chain boolean not null default false,
  payload_json jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider_name, network_code, external_event_id)
);

-- -----------------------------------------------------------------------------
-- 11. crypto_audit_logs (immutable administrative & security audit trail)
-- -----------------------------------------------------------------------------
create table if not exists public.crypto_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id text not null,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  network_code text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- ATOMIC SERVER-SIDE DATABASE FUNCTIONS (Double-Entry + Concurrency Safe)
-- -----------------------------------------------------------------------------

create or replace function public.ensure_usdt_account(
  p_user_id text,
  p_network_code text default 'TRON_NILE'
) returns public.usdt_accounts
language plpgsql security definer set search_path = public as $$
declare
  v_acc public.usdt_accounts;
  v_code text := 'USER:' || p_user_id || ':USDT:' || p_network_code;
begin
  insert into public.usdt_accounts (user_id, asset_code, network_code)
  values (p_user_id, 'USDT', p_network_code)
  on conflict (user_id, asset_code, network_code) do nothing;

  insert into public.ledger_accounts (account_code, account_type, owner_user_id, asset_code, network_code, description)
  values (v_code, 'LIABILITY', p_user_id, 'USDT', p_network_code, 'User USDT available balance liability')
  on conflict (account_code) do nothing;

  select * into v_acc from public.usdt_accounts
  where user_id = p_user_id and asset_code = 'USDT' and network_code = p_network_code;
  return v_acc;
end;
$$;

create or replace function public.execute_internal_usdt_transfer(
  p_sender_user_id text,
  p_recipient_user_id text,
  p_network_code text,
  p_amount numeric(30,6),
  p_idempotency_key text,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_sender public.usdt_accounts;
  v_recipient public.usdt_accounts;
  v_existing uuid;
  v_journal_id uuid := gen_random_uuid();
  v_ref_out text := 'UIT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_ref_in text := v_ref_out || '-R';
begin
  if p_sender_user_id = p_recipient_user_id then
    raise exception 'Cannot transfer USDT to the same account';
  end if;
  if p_amount <= 0 then
    raise exception 'Transfer amount must be positive';
  end if;

  select id into v_existing from public.crypto_transactions where idempotency_key = p_idempotency_key;
  if v_existing is not null then
    return v_existing;
  end if;

  perform public.ensure_usdt_account(p_sender_user_id, p_network_code);
  perform public.ensure_usdt_account(p_recipient_user_id, p_network_code);

  -- Lock accounts in deterministic order to prevent deadlocks
  if p_sender_user_id < p_recipient_user_id then
    select * into v_sender from public.usdt_accounts
      where user_id = p_sender_user_id and asset_code = 'USDT' and network_code = p_network_code for update;
    select * into v_recipient from public.usdt_accounts
      where user_id = p_recipient_user_id and asset_code = 'USDT' and network_code = p_network_code for update;
  else
    select * into v_recipient from public.usdt_accounts
      where user_id = p_recipient_user_id and asset_code = 'USDT' and network_code = p_network_code for update;
    select * into v_sender from public.usdt_accounts
      where user_id = p_sender_user_id and asset_code = 'USDT' and network_code = p_network_code for update;
  end if;

  if v_sender.account_status <> 'ACTIVE' or v_recipient.account_status <> 'ACTIVE' then
    raise exception 'Sender or recipient account is not active';
  end if;
  if v_sender.available_balance < p_amount then
    raise exception 'Insufficient available USDT balance';
  end if;

  update public.usdt_accounts
    set available_balance = available_balance - p_amount,
        version = version + 1,
        updated_at = now()
    where id = v_sender.id
    returning * into v_sender;

  update public.usdt_accounts
    set available_balance = available_balance + p_amount,
        version = version + 1,
        updated_at = now()
    where id = v_recipient.id
    returning * into v_recipient;

  insert into public.ledger_entries (journal_id, reference_id, tx_type, ledger_account_code, user_id, network_code, direction, amount, balance_after, idempotency_key)
  values
    (v_journal_id, v_ref_out, 'INTERNAL_TRANSFER', 'USER:' || p_sender_user_id || ':USDT:' || p_network_code, p_sender_user_id, p_network_code, 'DEBIT', p_amount, v_sender.available_balance, p_idempotency_key),
    (v_journal_id, v_ref_out, 'INTERNAL_TRANSFER', 'USER:' || p_recipient_user_id || ':USDT:' || p_network_code, p_recipient_user_id, p_network_code, 'CREDIT', p_amount, v_recipient.available_balance, p_idempotency_key);

  insert into public.crypto_transactions (reference_number, idempotency_key, user_id, counterparty_user_id, tx_type, network_code, amount, total_amount, status, note, journal_id)
  values
    (v_ref_out, p_idempotency_key, p_sender_user_id, p_recipient_user_id, 'INTERNAL_SENT', p_network_code, p_amount, p_amount, 'COMPLETED', p_note, v_journal_id),
    (v_ref_in, p_idempotency_key || ':rx', p_recipient_user_id, p_sender_user_id, 'INTERNAL_RECEIVED', p_network_code, p_amount, p_amount, 'COMPLETED', p_note, v_journal_id)
  returning id into v_existing;

  return v_existing;
end;
$$;

-- -----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (RLS) — STRICT DENY BY DEFAULT
-- -----------------------------------------------------------------------------
alter table public.admin_settings enable row level security;
alter table public.crypto_network_settings enable row level security;
alter table public.usdt_accounts enable row level security;
alter table public.deposit_addresses enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.crypto_transactions enable row level security;
alter table public.crypto_deposits enable row level security;
alter table public.crypto_withdrawals enable row level security;
alter table public.crypto_provider_events enable row level security;
alter table public.crypto_audit_logs enable row level security;

-- Authenticated users may READ ONLY their own records.
-- NO INSERT / UPDATE / DELETE policies for clients — mutations strictly via service_role RPC.
create policy "users_read_own_usdt_accounts"
  on public.usdt_accounts for select
  using (auth.uid()::text = user_id);

create policy "users_read_own_deposit_addresses"
  on public.deposit_addresses for select
  using (auth.uid()::text = user_id);

create policy "users_read_own_crypto_transactions"
  on public.crypto_transactions for select
  using (auth.uid()::text = user_id);

create policy "users_read_own_crypto_deposits"
  on public.crypto_deposits for select
  using (auth.uid()::text = user_id);

create policy "users_read_own_crypto_withdrawals"
  on public.crypto_withdrawals for select
  using (auth.uid()::text = user_id);

create policy "users_read_own_ledger_entries"
  on public.ledger_entries for select
  using (auth.uid()::text = user_id);

create policy "authenticated_read_public_network_settings"
  on public.crypto_network_settings for select
  using (auth.role() = 'authenticated');

-- Revoke direct execute from anon/public; allow service_role only on privileged functions
revoke all on function public.ensure_usdt_account(text, text) from public, anon;
revoke all on function public.execute_internal_usdt_transfer(text, text, text, numeric, text, text) from public, anon;
grant execute on function public.ensure_usdt_account(text, text) to service_role;
grant execute on function public.execute_internal_usdt_transfer(text, text, text, numeric, text, text) to service_role;
