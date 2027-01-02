-- Rukn External Wallet Provider Hub Schema (PostgreSQL / Supabase Reference Migration)
-- Covers all 11 core integration entities with strict RLS enabled by default.

create extension if not exists pgcrypto;

-- 1. payment_providers
create table if not exists public.payment_providers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  display_name text not null,
  display_name_ar text,
  logo_url text,
  description text,

  provider_type text not null
    check (provider_type in (
      'wallet',
      'bank',
      'payment_gateway',
      'digital_asset_network'
    )),

  environment text not null default 'sandbox'
    check (environment in ('sandbox', 'production')),

  base_url text,
  sandbox_url text,
  production_url text,

  auth_type text not null default 'HMAC'
    check (auth_type in ('OAUTH2', 'HMAC', 'MTLS', 'API_KEY', 'PALPAY_V1', 'JAWWALPAY_MPAY')),

  integration_status text not null default 'NOT_CONFIGURED'
    check (integration_status in (
      'NOT_CONFIGURED',
      'SANDBOX',
      'TESTING',
      'ACTIVE',
      'SUSPENDED',
      'MAINTENANCE',
      'FAILED_CONFIGURATION'
    )),

  enabled boolean not null default false,
  maintenance_mode boolean not null default false,
  sandbox_tests_passed boolean not null default false,
  production_approved_by text,
  production_approved_at timestamptz,

  capabilities_json jsonb not null default '{}'::jsonb,
  last_health_check_at timestamptz,
  last_health_status text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. provider_services (all disabled until officially documented & tested)
create table if not exists public.provider_services (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id) on delete cascade,
  beneficiary_verification boolean not null default false,
  transfer_quote boolean not null default false,
  outgoing_transfer boolean not null default false,
  incoming_transfer boolean not null default false,
  transaction_status boolean not null default false,
  cancellation boolean not null default false,
  refund_reversal boolean not null default false,
  webhook boolean not null default false,
  reconciliation boolean not null default false,
  updated_at timestamptz not null default now(),
  unique(provider_id)
);

-- 3. provider_credentials (references ONLY; raw secrets stay in Server Secret Manager / Vault)
create table if not exists public.provider_credentials (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id) on delete cascade,
  client_id_ref text,
  client_secret_ref text,
  api_key_ref text,
  access_token_ref text,
  signing_secret_ref text,
  certificate_ref text,
  token_expires_at timestamptz,
  key_version text,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  unique(provider_id)
);

-- 4. provider_currencies
create table if not exists public.provider_currencies (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id) on delete cascade,
  currency text not null,
  enabled boolean not null default true,
  service_availability text not null default 'AVAILABLE'
    check (service_availability in ('AVAILABLE', 'DEGRADED', 'MAINTENANCE', 'OFFLINE')),
  unique(provider_id, currency)
);

-- 5. provider_limits
create table if not exists public.provider_limits (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id) on delete cascade,
  currency text not null,
  min_amount numeric(24,8) not null default 1 check (min_amount >= 0),
  max_amount numeric(24,8) not null default 5000 check (max_amount >= min_amount),
  daily_limit numeric(24,8) not null default 15000 check (daily_limit >= 0),
  monthly_limit numeric(24,8) not null default 60000 check (monthly_limit >= daily_limit),
  updated_at timestamptz not null default now(),
  unique(provider_id, currency)
);

-- 6. provider_fees
create table if not exists public.provider_fees (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id) on delete cascade,
  currency text not null,
  fixed_fee numeric(24,8) not null default 0 check (fixed_fee >= 0),
  percentage_fee numeric(10,4) not null default 0 check (percentage_fee >= 0),
  exchange_rate_source text not null default 'RUKN_TREASURY_FX',
  fee_payer text not null default 'CUSTOMER' check (fee_payer in ('CUSTOMER', 'MERCHANT', 'SHARED')),
  updated_at timestamptz not null default now(),
  unique(provider_id, currency)
);

-- 7. provider_quotes
create table if not exists public.provider_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider_id uuid not null references public.payment_providers(id),
  provider_quote_id text not null,
  beneficiary_identifier text not null,
  beneficiary_verified boolean not null default false,
  beneficiary_display_name text,
  amount numeric(24,8) not null check (amount > 0),
  fee numeric(24,8) not null default 0 check (fee >= 0),
  total_debit numeric(24,8) not null check (total_debit >= amount),
  currency text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique(provider_id, provider_quote_id)
);

-- 8. provider_transactions
create table if not exists public.provider_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  provider_id uuid not null references public.payment_providers(id),
  internal_reference text not null unique,
  provider_reference text,
  idempotency_key text not null,
  quote_id uuid references public.provider_quotes(id),
  beneficiary_identifier text not null,
  beneficiary_display_name text,
  amount numeric(24,8) not null check (amount > 0),
  fee numeric(24,8) not null default 0 check (fee >= 0),
  total_debit numeric(24,8) not null check (total_debit >= amount),
  currency text not null,
  status text not null
    check (status in (
      'initiated',
      'pending_provider',
      'processing',
      'succeeded',
      'failed',
      'cancelled',
      'reversed',
      'review_required'
    )),
  provider_status text,
  failure_code text,
  failure_message text,
  is_sandbox_simulation boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  settled_at timestamptz,
  unique(provider_id, idempotency_key),
  unique(provider_id, provider_reference)
);

-- 9. provider_webhook_events
create table if not exists public.provider_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id),
  provider_event_id text,
  internal_reference text,
  signature_valid boolean not null default false,
  payload_hash text not null,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'verified', 'processed', 'rejected', 'failed')),
  rejection_reason text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique(provider_id, provider_event_id)
);

-- 10. provider_reconciliation
create table if not exists public.provider_reconciliation (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.payment_providers(id),
  run_date date not null default current_date,
  checked_count integer not null default 0,
  matched_count integer not null default 0,
  mismatch_count integer not null default 0,
  report_json jsonb not null default '[]'::jsonb,
  executed_by text not null,
  created_at timestamptz not null default now()
);

-- 11. provider_audit_logs
create table if not exists public.provider_audit_logs (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid references public.payment_providers(id) on delete set null,
  actor_uid text not null,
  actor_role text not null,
  action text not null,
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_provider_tx_user_created
  on public.provider_transactions(user_id, created_at desc);

create index if not exists idx_provider_tx_status
  on public.provider_transactions(status, created_at);

create index if not exists idx_provider_tx_reference
  on public.provider_transactions(internal_reference);

-- Enable RLS across all 11 tables; zero permissive public policies
alter table public.payment_providers enable row level security;
alter table public.provider_services enable row level security;
alter table public.provider_credentials enable row level security;
alter table public.provider_currencies enable row level security;
alter table public.provider_limits enable row level security;
alter table public.provider_fees enable row level security;
alter table public.provider_quotes enable row level security;
alter table public.provider_transactions enable row level security;
alter table public.provider_webhook_events enable row level security;
alter table public.provider_reconciliation enable row level security;
alter table public.provider_audit_logs enable row level security;

-- Seed HawlPay strictly in NOT_CONFIGURED state (Admin-only, hidden from customers)
insert into public.payment_providers (
  code, display_name, display_name_ar, provider_type, environment, integration_status, enabled, maintenance_mode
) values (
  'HAWLPAY', 'HawlPay', 'حول باي (HawlPay)', 'wallet', 'sandbox', 'NOT_CONFIGURED', false, false
) on conflict (code) do nothing;
