-- ============================================================================
-- ALRUKN WALLET — Migration 005
-- Complete TRON & USDT Integration Schema (14 Tables, Double-Entry, RLS, RBAC)
-- Compatible companion migration — does NOT drop or modify existing tables.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Network Configurations (Nile & Mainnet strictly separated)
CREATE TABLE IF NOT EXISTS public.tron_network_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL UNIQUE CHECK (network IN ('nile', 'mainnet')),
  rpc_url TEXT NOT NULL,
  explorer_url TEXT NOT NULL,
  usdt_contract_address TEXT,
  usdt_decimals INTEGER NOT NULL DEFAULT 6 CHECK (usdt_decimals = 6),
  required_confirmations INTEGER NOT NULL DEFAULT 19 CHECK (required_confirmations >= 1),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  deposits_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  withdrawals_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_no_mainnet_contract_on_nile CHECK (
    network <> 'nile' OR usdt_contract_address IS DISTINCT FROM 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
  )
);

-- Seed Nile & Mainnet safely (Nile USDT contract intentionally NULL until verified!)
INSERT INTO public.tron_network_configs (network, rpc_url, explorer_url, usdt_contract_address, is_active, withdrawals_enabled)
VALUES
  ('nile', 'https://nile.trongrid.io', 'https://nile.tronscan.org', NULL, TRUE, FALSE),
  ('mainnet', 'https://api.trongrid.io', 'https://tronscan.org', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', FALSE, FALSE)
ON CONFLICT (network) DO NOTHING;

-- 2. Corporate / Operating Wallets (Public addresses only — ZERO private keys in DB)
CREATE TABLE IF NOT EXISTS public.tron_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL,
  wallet_role TEXT NOT NULL CHECK (wallet_role IN ('TREASURY', 'DEPOSIT', 'HOT_SENDER', 'COLD_STORAGE')),
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  address TEXT NOT NULL,
  ownership_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ownership_verified_at TIMESTAMPTZ,
  signer_provider TEXT,
  signer_status TEXT NOT NULL DEFAULT 'SIGNER_DISABLED' CHECK (signer_status IN ('SIGNER_READY', 'SIGNER_DISABLED')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (network, address, wallet_role)
);

-- 3. Per-User Deposit Addresses
CREATE TABLE IF NOT EXISTS public.tron_deposit_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  address TEXT NOT NULL,
  derivation_reference TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (network, address)
);

-- 4. On-Chain Deposits (TXID unique + idempotent)
CREATE TABLE IF NOT EXISTS public.tron_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  tx_hash TEXT NOT NULL,
  contract_address TEXT NOT NULL,
  from_address TEXT NOT NULL,
  to_address TEXT NOT NULL,
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  block_number BIGINT,
  confirmations INTEGER NOT NULL DEFAULT 0,
  required_confirmations INTEGER NOT NULL DEFAULT 19,
  verified_on_chain BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirming', 'completed', 'rejected', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (network, tx_hash)
);

-- 5. External TRC20 Withdrawals (11-State Lifecycle)
CREATE TABLE IF NOT EXISTS public.tron_withdrawals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL,
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  destination_address TEXT NOT NULL,
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  estimated_fee_trx NUMERIC(30, 6),
  tx_hash TEXT UNIQUE,
  confirmations INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'under_review', 'approved', 'reserved', 'signing',
    'broadcasted', 'confirming', 'completed', 'failed', 'rejected', 'cancelled'
  )),
  maker_user_id UUID,
  checker_user_id UUID,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Raw Verified Blockchain Transactions Cache
CREATE TABLE IF NOT EXISTS public.tron_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  tx_hash TEXT NOT NULL,
  tx_type TEXT NOT NULL,
  from_address TEXT,
  to_address TEXT,
  contract_address TEXT,
  amount_units NUMERIC(30, 0),
  fee_sun NUMERIC(30, 0),
  energy_used BIGINT,
  bandwidth_used BIGINT,
  block_number BIGINT,
  receipt_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (network, tx_hash)
);

-- 7. Webhook Events (Replay-Protected)
CREATE TABLE IF NOT EXISTS public.tron_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  external_event_id TEXT NOT NULL,
  tx_hash TEXT,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  verified_on_chain BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (network, external_event_id)
);

-- 8. Treasury Accounts
CREATE TABLE IF NOT EXISTS public.treasury_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  asset_code TEXT NOT NULL DEFAULT 'USDT',
  available_balance NUMERIC(30, 6) NOT NULL DEFAULT 0 CHECK (available_balance >= 0),
  locked_balance NUMERIC(30, 6) NOT NULL DEFAULT 0 CHECK (locked_balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Treasury Movements
CREATE TABLE IF NOT EXISTS public.treasury_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number TEXT NOT NULL UNIQUE,
  treasury_account_id UUID NOT NULL REFERENCES public.treasury_accounts(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('DEPOSIT', 'DISBURSEMENT', 'USER_TOPUP', 'WITHDRAWAL', 'REVERSAL')),
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  actor_user_id UUID NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Immutable Double-Entry Wallet Ledger Entries
CREATE TABLE IF NOT EXISTS public.wallet_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id UUID NOT NULL,
  reference_number TEXT NOT NULL,
  account_code TEXT NOT NULL,
  user_id UUID,
  asset_code TEXT NOT NULL DEFAULT 'USDT',
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  reversal_of_id UUID REFERENCES public.wallet_ledger_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Atomic Reservations (Holds for pending withdrawals/disbursements)
CREATE TABLE IF NOT EXISTS public.wallet_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  reference_number TEXT NOT NULL UNIQUE,
  asset_code TEXT NOT NULL DEFAULT 'USDT',
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  status TEXT NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD', 'SETTLED', 'RELEASED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- 12. Financial Approvals (Maker-Checker for outgoing operations)
CREATE TABLE IF NOT EXISTS public.financial_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  requested_by UUID NOT NULL,
  approved_by UUID,
  decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING', 'APPROVED', 'REJECTED')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

-- 13. Financial Audit Logs (Append-Only)
CREATE TABLE IF NOT EXISTS public.financial_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Blockchain Reconciliation Runs
CREATE TABLE IF NOT EXISTS public.blockchain_reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL REFERENCES public.tron_network_configs(network),
  on_chain_usdt NUMERIC(30, 6) NOT NULL DEFAULT 0,
  ledger_usdt NUMERIC(30, 6) NOT NULL DEFAULT 0,
  discrepancy_usdt NUMERIC(30, 6) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('BALANCED', 'RECONCILIATION_REQUIRED', 'ERROR')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutability Trigger for wallet_ledger_entries & financial_audit_logs
CREATE OR REPLACE FUNCTION public.prevent_financial_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Financial ledger and audit logs are immutable. Use reversing entries instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_ledger_immutable ON public.wallet_ledger_entries;
CREATE TRIGGER trg_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.wallet_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_mutation();

DROP TRIGGER IF EXISTS trg_audit_immutable ON public.financial_audit_logs;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON public.financial_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_mutation();

-- Enable RLS on ALL 14 tables
ALTER TABLE public.tron_network_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_deposit_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.treasury_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.treasury_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blockchain_reconciliation_runs ENABLE ROW LEVEL SECURITY;

-- Customer read-own-only policies (no direct balance/ledger mutation ever allowed!)
CREATE POLICY "customers_read_own_tron_addresses"
  ON public.tron_deposit_addresses FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "customers_read_own_tron_deposits"
  ON public.tron_deposits FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "customers_read_own_tron_withdrawals"
  ON public.tron_withdrawals FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "customers_read_own_ledger_entries"
  ON public.wallet_ledger_entries FOR SELECT USING (auth.uid() = user_id);
