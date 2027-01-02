-- =============================================================================
-- 008_rukn_treasury_external_withdrawals.sql
-- Additive migration ONLY (ZERO DROP / DELETE / TRUNCATE).
-- Implements RUKN TREASURY & AUTOMATIC EXTERNAL USDT TRC20 WITHDRAWAL schema + RLS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.tron_network_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL UNIQUE CHECK (network IN ('nile', 'mainnet')),
  rpc_url TEXT NOT NULL,
  explorer_url TEXT NOT NULL,
  is_testnet BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  required_confirmations INT NOT NULL DEFAULT 19,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS public.tron_treasury_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL UNIQUE REFERENCES public.tron_network_settings(network),
  treasury_address TEXT NOT NULL,
  hd_wallet_status TEXT NOT NULL DEFAULT 'HD_WALLET_NOT_CONFIGURED' CHECK (hd_wallet_status IN ('READY', 'HD_WALLET_NOT_CONFIGURED')),
  ownership_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ownership_verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tron_contract_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL REFERENCES public.tron_network_settings(network),
  symbol TEXT NOT NULL,
  contract_address TEXT NOT NULL,
  decimals INT CHECK (decimals IS NULL OR decimals BETWEEN 0 AND 18),
  is_verified_on_chain BOOLEAN NOT NULL DEFAULT FALSE,
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  last_verified_at TIMESTAMPTZ,
  UNIQUE(network, contract_address)
);

CREATE TABLE IF NOT EXISTS public.tron_signer_health (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'SIGNER_DISABLED' CHECK (status IN ('SIGNER_READY', 'SIGNER_DISABLED')),
  signer_disabled BOOLEAN NOT NULL DEFAULT TRUE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note TEXT
);

CREATE TABLE IF NOT EXISTS public.tron_ownership_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  nonce TEXT NOT NULL UNIQUE,
  challenge_message TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.external_withdrawal_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL UNIQUE REFERENCES public.tron_network_settings(network),
  withdrawals_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  emergency_stop BOOLEAN NOT NULL DEFAULT TRUE,
  liquidity_reserve_ratio_bps INT NOT NULL DEFAULT 1000 CHECK (liquidity_reserve_ratio_bps BETWEEN 0 AND 9000),
  network_fee_micro BIGINT NOT NULL DEFAULT 1000000 CHECK (network_fee_micro >= 0),
  service_fee_micro BIGINT NOT NULL DEFAULT 500000 CHECK (service_fee_micro >= 0),
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.external_withdrawal_limits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL UNIQUE REFERENCES public.tron_network_settings(network),
  min_withdrawal_micro BIGINT NOT NULL DEFAULT 5000000,
  max_withdrawal_micro BIGINT NOT NULL DEFAULT 1000000000,
  daily_user_limit_micro BIGINT NOT NULL DEFAULT 2500000000,
  monthly_user_limit_micro BIGINT NOT NULL DEFAULT 25000000000,
  daily_treasury_limit_micro BIGINT NOT NULL DEFAULT 25000000000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.external_withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  network TEXT NOT NULL CHECK (network IN ('nile', 'mainnet')),
  contract_address TEXT NOT NULL,
  destination_address TEXT NOT NULL,
  amount_micro BIGINT NOT NULL CHECK (amount_micro > 0),
  network_fee_micro BIGINT NOT NULL DEFAULT 0 CHECK (network_fee_micro >= 0),
  service_fee_micro BIGINT NOT NULL DEFAULT 0 CHECK (service_fee_micro >= 0),
  total_debit_micro BIGINT NOT NULL CHECK (total_debit_micro > 0),
  status TEXT NOT NULL CHECK (status IN (
    'PENDING_VALIDATION', 'VALIDATED', 'FUNDS_RESERVED', 'SIGNING', 'SIGNED',
    'BROADCASTING', 'BROADCASTED', 'CONFIRMING', 'CONFIRMED',
    'FAILED', 'REJECTED', 'CANCELLED', 'RECONCILIATION_REQUIRED'
  )),
  tx_hash TEXT UNIQUE,
  confirmations INT NOT NULL DEFAULT 0,
  failure_code TEXT,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.external_withdrawal_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id UUID NOT NULL REFERENCES public.external_withdrawal_requests(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  detail TEXT,
  actor_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tron_transaction_monitoring (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL,
  tx_hash TEXT NOT NULL UNIQUE,
  block_number BIGINT,
  confirmations INT NOT NULL DEFAULT 0,
  receipt_status TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tron_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_ewr_user_created ON public.external_withdrawal_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ewr_status ON public.external_withdrawal_requests(status);
CREATE INDEX IF NOT EXISTS idx_ewe_withdrawal ON public.external_withdrawal_events(withdrawal_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tron_audit_created ON public.tron_audit_logs(created_at DESC);

-- Enable strict Row Level Security (clients cannot tamper with status, TXID, or secrets)
ALTER TABLE public.tron_network_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_treasury_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_contract_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_signer_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_ownership_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_withdrawal_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_withdrawal_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_withdrawal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_transaction_monitoring ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tron_audit_logs ENABLE ROW LEVEL SECURITY;

-- Users can ONLY read their own withdrawal requests; all writes go through backend service_role
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'external_withdrawal_requests' AND policyname = 'ewr_user_read_own_only'
  ) THEN
    CREATE POLICY ewr_user_read_own_only
      ON public.external_withdrawal_requests
      FOR SELECT
      USING (auth.uid()::text = user_id);
  END IF;
END $$;
