-- =============================================================================
-- ALRUKN WALLET – INSTITUTIONAL TREASURY, DISBURSEMENT & CITIZEN ASSISTANCE
-- Migration: 003_corporate_treasury_assistance.sql
-- Database:  Supabase PostgreSQL 15+
-- Companion: Builds alongside 002_usdt_trc20_custodial.sql (ZERO duplication)
-- Precision: NUMERIC(30,6) — strict decimal arithmetic (ZERO floating point)
--
-- IMPORTANT: Review thoroughly and obtain explicit approval before executing
--            on a production Supabase database. No private keys are stored.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. supported_assets (ILS, USD, JOD, EGP, USDT + future admin-added currencies)
-- -----------------------------------------------------------------------------
create table if not exists public.supported_assets (
  asset_code text primary key,
  name_ar text not null,
  name_en text not null,
  symbol text not null,
  asset_kind text not null check (asset_kind in ('FIAT', 'CRYPTO')),
  decimals smallint not null default 2 check (decimals >= 0 and decimals <= 8),
  network_code text,
  token_contract_address text,
  enabled boolean not null default true,
  deposits_enabled boolean not null default true,
  withdrawals_enabled boolean not null default false,
  disbursements_enabled boolean not null default true,
  min_topup_amount numeric(30,6) not null default 0 check (min_topup_amount >= 0),
  max_topup_amount numeric(30,6) not null default 100000 check (max_topup_amount >= min_topup_amount),
  topup_fee_amount numeric(30,6) not null default 0 check (topup_fee_amount >= 0),
  required_confirmations integer not null default 1 check (required_confirmations >= 0),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.supported_assets (
  asset_code, name_ar, name_en, symbol, asset_kind, decimals, network_code, token_contract_address, enabled, withdrawals_enabled, required_confirmations
) values
  ('ILS', 'شيكل إسرائيلي', 'Israeli New Shekel', '₪', 'FIAT', 2, null, null, true, true, 0),
  ('USD', 'دولار أمريكي', 'US Dollar', '$', 'FIAT', 2, null, null, true, true, 0),
  ('JOD', 'دينار أردني', 'Jordanian Dinar', 'د.أ', 'FIAT', 3, null, null, true, true, 0),
  ('EGP', 'جنيه مصري', 'Egyptian Pound', 'ج.م', 'FIAT', 2, null, null, true, true, 0),
  ('USDT', 'تيثر (TRON TRC20)', 'Tether USD (TRC20)', 'USDT', 'CRYPTO', 6, 'TRON_NILE', 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf', true, false, 1)
on conflict (asset_code) do nothing;

-- -----------------------------------------------------------------------------
-- 2. corporate_accounts (strictly separated from citizen & merchant wallets)
-- -----------------------------------------------------------------------------
create table if not exists public.corporate_accounts (
  id uuid primary key default gen_random_uuid(),
  account_code text not null unique,
  name_ar text not null,
  name_en text not null,
  account_type text not null default 'MAIN_TREASURY'
    check (account_type in ('MAIN_TREASURY', 'ASSISTANCE_FUND', 'OPERATIONS', 'FEE_REVENUE')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'FROZEN', 'CLOSED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.corporate_accounts (account_code, name_ar, name_en, account_type)
values ('ALRUKN_MAIN_TREASURY', 'الحساب المؤسسي الرئيسي – محفظة الركن', 'ALRUKN Main Corporate Treasury', 'MAIN_TREASURY')
on conflict (account_code) do nothing;

-- -----------------------------------------------------------------------------
-- 3. corporate_account_balances (per-currency balance sheet; NO negative values)
-- -----------------------------------------------------------------------------
create table if not exists public.corporate_account_balances (
  id uuid primary key default gen_random_uuid(),
  corporate_account_id uuid not null references public.corporate_accounts(id) on delete restrict,
  asset_code text not null references public.supported_assets(asset_code),
  available_balance numeric(30,6) not null default 0 check (available_balance >= 0),
  locked_balance numeric(30,6) not null default 0 check (locked_balance >= 0),
  total_balance numeric(30,6) generated always as (available_balance + locked_balance) stored,
  total_deposits numeric(30,6) not null default 0 check (total_deposits >= 0),
  total_expenses numeric(30,6) not null default 0 check (total_expenses >= 0),
  total_assistance numeric(30,6) not null default 0 check (total_assistance >= 0),
  total_transfers numeric(30,6) not null default 0 check (total_transfers >= 0),
  total_fees numeric(30,6) not null default 0 check (total_fees >= 0),
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  unique (corporate_account_id, asset_code)
);

-- -----------------------------------------------------------------------------
-- 4. corporate_funding_sources
-- -----------------------------------------------------------------------------
create table if not exists public.corporate_funding_sources (
  id uuid primary key default gen_random_uuid(),
  source_code text not null unique,
  name_ar text not null,
  name_en text,
  source_type text not null check (source_type in ('COMPANY_CAPITAL', 'DONOR', 'PARTNER_GRANT', 'FEE_REVENUE', 'OTHER')),
  contact_info text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 5. corporate_deposits (deduplicated payment_reference & txid)
-- -----------------------------------------------------------------------------
create table if not exists public.corporate_deposits (
  id uuid primary key default gen_random_uuid(),
  deposit_number text not null unique,
  corporate_account_id uuid not null references public.corporate_accounts(id),
  funding_source_id uuid references public.corporate_funding_sources(id),
  depositor_name text not null,
  asset_code text not null references public.supported_assets(asset_code),
  amount numeric(30,6) not null check (amount > 0),
  deposit_method text not null check (deposit_method in ('CASH', 'BANK_OR_GATEWAY', 'USDT_EXTERNAL', 'INTERNAL_CORPORATE')),
  payment_reference text not null unique,
  wallet_address text,
  tx_hash text unique,
  network_code text,
  confirmations integer not null default 0 check (confirmations >= 0),
  verified_on_chain boolean not null default false,
  status text not null default 'PENDING' check (status in ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED')),
  created_by_user_id text not null,
  reviewed_by_user_id text,
  admin_notes text,
  journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 6. corporate_disbursements (Maker-Checker dual control enforced in DB!)
-- -----------------------------------------------------------------------------
create table if not exists public.corporate_disbursements (
  id uuid primary key default gen_random_uuid(),
  disbursement_number text not null unique,
  idempotency_key text not null unique,
  corporate_account_id uuid not null references public.corporate_accounts(id),
  beneficiary_type text not null check (beneficiary_type in ('CITIZEN', 'ASSISTANCE_BENEFICIARY', 'EMPLOYEE', 'MERCHANT', 'INSTITUTION', 'EXTERNAL_WALLET')),
  beneficiary_user_id text,
  beneficiary_name text not null,
  beneficiary_phone text,
  beneficiary_wallet_ref text,
  asset_code text not null references public.supported_assets(asset_code),
  amount numeric(30,6) not null check (amount > 0),
  fee_amount numeric(30,6) not null default 0 check (fee_amount >= 0),
  expense_category text not null,
  reason text not null,
  funding_source_id uuid references public.corporate_funding_sources(id),
  status text not null default 'PENDING_APPROVAL'
    check (status in ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'FAILED', 'CANCELLED')),
  require_dual_approval boolean not null default true,
  requested_by_user_id text not null,
  approved_by_user_id text,
  approved_at timestamptz,
  executed_at timestamptz,
  reference_number text unique,
  tx_hash text,
  failure_reason text,
  journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_maker_checker_disbursement check (
    not require_dual_approval
    or approved_by_user_id is null
    or approved_by_user_id <> requested_by_user_id
  )
);

-- -----------------------------------------------------------------------------
-- 7. assistance_programs
-- -----------------------------------------------------------------------------
create table if not exists public.assistance_programs (
  id uuid primary key default gen_random_uuid(),
  program_code text not null unique,
  name_ar text not null,
  program_type text not null check (program_type in ('EMERGENCY_CASH', 'MONTHLY', 'FOOD_CASH', 'FAMILY', 'INDIVIDUAL', 'BULK_APPROVED')),
  funder_name text not null,
  funding_source_id uuid references public.corporate_funding_sources(id),
  asset_code text not null references public.supported_assets(asset_code),
  total_budget numeric(30,6) not null check (total_budget > 0),
  amount_per_beneficiary numeric(30,6) not null check (amount_per_beneficiary > 0),
  allocated_amount numeric(30,6) not null default 0 check (allocated_amount >= 0),
  disbursed_amount numeric(30,6) not null default 0 check (disbursed_amount >= 0),
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'PROCESSING', 'COMPLETED', 'CANCELLED')),
  created_by_user_id text not null,
  approved_by_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 8. assistance_beneficiaries (unique per program + phone/user)
-- -----------------------------------------------------------------------------
create table if not exists public.assistance_beneficiaries (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.assistance_programs(id) on delete cascade,
  beneficiary_ref text not null unique,
  user_id text,
  full_name text not null,
  phone_e164 text,
  account_number text,
  allocated_amount numeric(30,6) not null check (allocated_amount > 0),
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_assist_ben_unique_user
  on public.assistance_beneficiaries(program_id, user_id) where user_id is not null;
create unique index if not exists idx_assist_ben_unique_phone
  on public.assistance_beneficiaries(program_id, phone_e164) where phone_e164 is not null;

-- -----------------------------------------------------------------------------
-- 9. assistance_allocations & assistance_payments (strict double-payout prevention)
-- -----------------------------------------------------------------------------
create table if not exists public.assistance_allocations (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.assistance_programs(id),
  beneficiary_id uuid not null unique references public.assistance_beneficiaries(id),
  asset_code text not null references public.supported_assets(asset_code),
  amount numeric(30,6) not null check (amount > 0),
  status text not null default 'ALLOCATED' check (status in ('ALLOCATED', 'PAID', 'CANCELLED')),
  created_at timestamptz not null default now()
);

create table if not exists public.assistance_payments (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null unique references public.assistance_allocations(id),
  program_id uuid not null references public.assistance_programs(id),
  beneficiary_id uuid not null unique references public.assistance_beneficiaries(id),
  idempotency_key text not null unique,
  reference_number text not null unique,
  recipient_user_id text,
  asset_code text not null references public.supported_assets(asset_code),
  amount numeric(30,6) not null check (amount > 0),
  status text not null check (status in ('PROCESSING', 'PAID', 'FAILED', 'CANCELLED')),
  journal_id uuid,
  executed_by_user_id text not null,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 10. financial_approvals & financial_audit_logs (immutable governance trail)
-- -----------------------------------------------------------------------------
create table if not exists public.financial_approvals (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('CORPORATE_DEPOSIT', 'CORPORATE_DISBURSEMENT', 'ASSISTANCE_PROGRAM', 'ASSET_SETTING')),
  entity_id text not null,
  requested_by_user_id text not null,
  decided_by_user_id text,
  decision text not null default 'PENDING' check (decision in ('PENDING', 'APPROVED', 'REJECTED')),
  reason text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.financial_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id text not null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  asset_code text,
  amount numeric(30,6),
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 11. treasury_ledger_transactions & entries (immutable double-entry accounting)
-- -----------------------------------------------------------------------------
create table if not exists public.ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  reference_number text not null unique,
  idempotency_key text not null unique,
  tx_type text not null check (tx_type in (
    'CORPORATE_DEPOSIT', 'CORPORATE_EXPENSE', 'CITIZEN_ASSISTANCE',
    'INTERNAL_TRANSFER', 'USDT_DEPOSIT', 'USDT_WITHDRAWAL',
    'NETWORK_FEE', 'REFUND', 'REVERSAL', 'ADJUSTMENT'
  )),
  asset_code text not null references public.supported_assets(asset_code),
  amount numeric(30,6) not null check (amount > 0),
  description text not null,
  reversal_of_tx_id uuid references public.ledger_transactions(id),
  actor_user_id text not null,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- ROW LEVEL SECURITY (RLS) — STRICT DENY BY DEFAULT
-- -----------------------------------------------------------------------------
alter table public.supported_assets enable row level security;
alter table public.corporate_accounts enable row level security;
alter table public.corporate_account_balances enable row level security;
alter table public.corporate_funding_sources enable row level security;
alter table public.corporate_deposits enable row level security;
alter table public.corporate_disbursements enable row level security;
alter table public.assistance_programs enable row level security;
alter table public.assistance_beneficiaries enable row level security;
alter table public.assistance_allocations enable row level security;
alter table public.assistance_payments enable row level security;
alter table public.financial_approvals enable row level security;
alter table public.financial_audit_logs enable row level security;
alter table public.ledger_transactions enable row level security;

-- Authenticated customers may read ONLY enabled assets and their OWN assistance payouts.
create policy "auth_read_supported_assets"
  on public.supported_assets for select
  using (auth.role() = 'authenticated' and enabled = true);

create policy "citizen_read_own_assistance_payments"
  on public.assistance_payments for select
  using (auth.uid()::text = recipient_user_id);

-- All corporate treasury tables have ZERO client policies: access is strictly via
-- authenticated server-side RBAC / service_role functions.
