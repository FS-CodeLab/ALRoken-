-- ============================================================================
-- ALRUKN WALLET — Migration 009: Treasury Diagnostics Remediation
-- Additive, non-destructive PostgreSQL/Supabase migration.
-- Preserves all existing tables, rows, balances, and audit history.
-- ============================================================================

-- 1. Add source_type & blockchain_txid provenance fields to ledger/transactions
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'crypto_ledger_entries') THEN
    ALTER TABLE crypto_ledger_entries
      ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'UNKNOWN_LEGACY'
        CHECK (source_type IN (
          'CONFIRMED_BLOCKCHAIN_DEPOSIT',
          'INTERNAL_TRANSFER',
          'CORPORATE_ALLOCATION',
          'CORRECTIVE_ADJUSTMENT',
          'UNKNOWN_LEGACY'
        )),
      ADD COLUMN IF NOT EXISTS blockchain_txid TEXT NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'crypto_transactions') THEN
    ALTER TABLE crypto_transactions
      ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'UNKNOWN_LEGACY'
        CHECK (source_type IN (
          'CONFIRMED_BLOCKCHAIN_DEPOSIT',
          'INTERNAL_TRANSFER',
          'CORPORATE_ALLOCATION',
          'CORRECTIVE_ADJUSTMENT',
          'UNKNOWN_LEGACY'
        )),
      ADD COLUMN IF NOT EXISTS blockchain_txid TEXT NULL,
      ADD COLUMN IF NOT EXISTS on_chain_backed BOOLEAN NOT NULL DEFAULT FALSE;
  END IF;
END $$;

-- 2. Canonical External Withdrawal Control Settings (single source of truth)
CREATE TABLE IF NOT EXISTS external_withdrawal_policy_settings (
  id TEXT PRIMARY KEY DEFAULT 'GLOBAL',
  external_withdrawals_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  external_withdrawals_emergency_stop BOOLEAN NOT NULL DEFAULT TRUE,
  approval_policy TEXT NOT NULL DEFAULT 'AUTO_WITH_RISK_CONTROLS'
    CHECK (approval_policy IN ('AUTO_WITH_RISK_CONTROLS', 'EXCEPTIONAL_MANUAL_REVIEW')),
  monitor_broadcasted_when_disabled BOOLEAN NOT NULL DEFAULT TRUE,
  require_verified_funding_source BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT NULL,
  updated_reason TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO external_withdrawal_policy_settings (
  id,
  external_withdrawals_enabled,
  external_withdrawals_emergency_stop,
  approval_policy,
  updated_reason
)
VALUES (
  'GLOBAL',
  FALSE,
  TRUE,
  'AUTO_WITH_RISK_CONTROLS',
  'Safe default: disabled until signer, contract, API key, ownership proof, and reconciliation pass'
)
ON CONFLICT (id) DO NOTHING;

-- 3. Immutable Reconciliation Snapshots Table (append-only audit trail)
CREATE TABLE IF NOT EXISTS treasury_reconciliation_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network_code TEXT NOT NULL,
  treasury_address TEXT NOT NULL,
  ledger_balance_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  available_balance_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  reserved_balance_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  onchain_treasury_usdt_micro NUMERIC(38,0) NULL,
  onchain_treasury_trx_sun NUMERIC(38,0) NULL,
  confirmed_deposits_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  internal_transfers_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  confirmed_withdrawals_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  unbacked_delta_micro NUMERIC(38,0) NULL,
  reconciliation_status TEXT NOT NULL
    CHECK (reconciliation_status IN ('BALANCED', 'DISCREPANCY_DETECTED', 'ONCHAIN_UNAVAILABLE')),
  notes TEXT NULL,
  checked_by TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_snapshots_net_time
  ON treasury_reconciliation_snapshots (network_code, created_at DESC);

-- 4. Enable RLS on new tables (deny-by-default for anon/public)
ALTER TABLE external_withdrawal_policy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE treasury_reconciliation_snapshots ENABLE ROW LEVEL SECURITY;

-- 5. Additive index for tracing transactions by blockchain_txid and source_type
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'crypto_transactions') THEN
    CREATE INDEX IF NOT EXISTS idx_crypto_tx_source_type ON crypto_transactions (source_type);
    CREATE INDEX IF NOT EXISTS idx_crypto_tx_blockchain_txid ON crypto_transactions (blockchain_txid)
      WHERE blockchain_txid IS NOT NULL;
  END IF;
END $$;
