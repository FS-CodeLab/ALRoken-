-- =============================================================================
-- RUKN IPS ENGINE – INSTANT PAYMENT SYSTEM (PostgreSQL Migration 001)
-- Production-Only Instant Transfers, Double-Entry Ledger & Audit Trail
-- Precision: BIGINT minor units (agorot/cents/fils) — ZERO FLOAT for money.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. wallets
CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_uid VARCHAR(128) NOT NULL,
  account_number VARCHAR(32) UNIQUE NOT NULL,
  wallet_number VARCHAR(32) UNIQUE NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'RESTRICTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. wallet_accounts (multi-currency minor-unit buckets)
CREATE TABLE IF NOT EXISTS wallet_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  personal_available_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_available_minor >= 0),
  personal_reserved_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_reserved_minor >= 0),
  personal_pending_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_pending_minor >= 0),
  aid_available_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_available_minor >= 0),
  aid_restricted_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_restricted_minor >= 0),
  aid_reserved_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_reserved_minor >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wallet_id, currency)
);

-- 3. ledger_accounts (chart of accounts for double-entry accounting)
CREATE TABLE IF NOT EXISTS ledger_accounts (
  code VARCHAR(64) PRIMARY KEY,
  name_ar VARCHAR(160) NOT NULL,
  name_en VARCHAR(160) NOT NULL,
  account_type VARCHAR(24) NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'REVENUE', 'EXPENSE', 'ESCROW')),
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. provider_connections (production-only IPS provider registry, zero plaintext secrets)
CREATE TABLE IF NOT EXISTS provider_connections (
  provider_id VARCHAR(64) PRIMARY KEY,
  display_name VARCHAR(120) NOT NULL,
  display_name_ar VARCHAR(120) NOT NULL,
  environment VARCHAR(16) NOT NULL DEFAULT 'PRODUCTION' CHECK (environment = 'PRODUCTION'),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  readiness_status VARCHAR(32) NOT NULL DEFAULT 'NOT_CONFIGURED'
    CHECK (readiness_status IN ('NOT_CONFIGURED', 'MISSING_CREDENTIALS', 'ENDPOINT_DOCS_REQUIRED', 'INVALID_CONFIGURATION', 'AUTH_FAILED', 'UNREACHABLE', 'ACTIVE')),
  base_url TEXT NOT NULL,
  base_url_verified BOOLEAN NOT NULL DEFAULT FALSE,
  auth_scheme VARCHAR(32) NOT NULL CHECK (auth_scheme IN ('BEARER', 'API_KEY_HEADER', 'CLIENT_CREDENTIALS', 'HMAC_SHA256')),
  timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (timeout_ms BETWEEN 3000 AND 30000),
  refund_supported BOOLEAN NOT NULL DEFAULT FALSE,
  endpoint_map_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_tested_at TIMESTAMPTZ,
  last_test_ok BOOLEAN,
  last_test_http_status INTEGER,
  last_test_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. provider_credentials (encrypted server-only credential envelopes; never plaintext)
CREATE TABLE IF NOT EXISTS provider_credentials (
  credential_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id) ON DELETE CASCADE,
  key_name VARCHAR(64) NOT NULL,
  ciphertext_aes256gcm TEXT NOT NULL,
  masked_tail VARCHAR(24) NOT NULL,
  rotated_count INTEGER NOT NULL DEFAULT 1,
  expires_at TIMESTAMPTZ,
  updated_by_uid VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, key_name)
);

-- 6. beneficiaries (verified IPS recipients)
CREATE TABLE IF NOT EXISTS beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_uid VARCHAR(128) NOT NULL,
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id),
  beneficiary_type VARCHAR(32) NOT NULL CHECK (beneficiary_type IN ('MOBILE', 'FINANCIAL_ALIAS', 'IBAN_BANK_ACCOUNT', 'WALLET_ID')),
  participant_code VARCHAR(40) NOT NULL,
  participant_name VARCHAR(140),
  identifier VARCHAR(120) NOT NULL,
  verified_name VARCHAR(150) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  can_receive BOOLEAN NOT NULL DEFAULT TRUE,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_uid, provider_id, beneficiary_type, participant_code, identifier)
);

-- 7. transactions (IPS & wallet transaction header)
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_tx_id VARCHAR(128) UNIQUE NOT NULL,
  reference_number VARCHAR(40) UNIQUE NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  tx_type VARCHAR(32) NOT NULL CHECK (tx_type IN ('IPS_INSTANT_TRANSFER', 'IPS_REFUND', 'P2P_TRANSFER', 'REVERSAL')),
  sender_uid VARCHAR(128) NOT NULL,
  sender_name VARCHAR(150) NOT NULL,
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id),
  provider_tx_id VARCHAR(128),
  provider_reference VARCHAR(128),
  beneficiary_type VARCHAR(32) NOT NULL,
  participant_code VARCHAR(40) NOT NULL,
  beneficiary_identifier VARCHAR(120) NOT NULL,
  beneficiary_name VARCHAR(150) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  total_debit_minor BIGINT NOT NULL CHECK (total_debit_minor = amount_minor + fee_minor),
  canonical_status VARCHAR(24) NOT NULL
    CHECK (canonical_status IN ('CREATED', 'PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'REVERSED', 'UNKNOWN')),
  http_status INTEGER,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sender_uid, idempotency_key)
);

-- 8. ledger_entries (immutable double-entry debit/credit legs)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id VARCHAR(128) UNIQUE NOT NULL,
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  reference_number VARCHAR(40) NOT NULL,
  owner_uid VARCHAR(128) NOT NULL,
  account_code VARCHAR(64) NOT NULL REFERENCES ledger_accounts(code),
  direction VARCHAR(6) NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  balance_after_minor BIGINT NOT NULL CHECK (balance_after_minor >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. transaction_attempts (provider HTTP dispatch & inquiry attempts, redacted)
CREATE TABLE IF NOT EXISTS transaction_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id),
  attempt_type VARCHAR(24) NOT NULL CHECK (attempt_type IN ('PRE_TRANSFER', 'EXECUTE', 'INQUIRY', 'REFUND')),
  http_status INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  canonical_status VARCHAR(24) NOT NULL,
  request_redacted_json JSONB,
  response_redacted_json JSONB,
  error_code VARCHAR(64),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. provider_webhooks (inbound anti-replay verified webhook events)
CREATE TABLE IF NOT EXISTS provider_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id),
  event_id VARCHAR(140) NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  reference_number VARCHAR(40),
  canonical_status VARCHAR(24),
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  outcome VARCHAR(32) NOT NULL CHECK (outcome IN ('PROCESSED', 'REJECTED', 'AMOUNT_MISMATCH')),
  payload_redacted_json JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, event_id)
);

-- 11. transaction_refunds (duplicate-guarded refund & recall audit records)
CREATE TABLE IF NOT EXISTS transaction_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id VARCHAR(128) UNIQUE NOT NULL,
  transaction_id UUID UNIQUE NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  provider_id VARCHAR(64) NOT NULL REFERENCES provider_connections(provider_id),
  provider_refund_id VARCHAR(128),
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  refund_amount_minor BIGINT NOT NULL CHECK (refund_amount_minor > 0),
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING', 'REVERSED', 'FAILED', 'UNKNOWN')),
  actor_uid VARCHAR(128) NOT NULL,
  actor_email VARCHAR(200) NOT NULL,
  actor_role VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. transaction_fees (fee policy snapshots per transaction)
CREATE TABLE IF NOT EXISTS transaction_fees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID UNIQUE NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  fee_minor BIGINT NOT NULL CHECK (fee_minor >= 0),
  fee_rule_snapshot VARCHAR(200) NOT NULL,
  collected BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. reconciliation_records (internal ledger vs IPS provider matching)
CREATE TABLE IF NOT EXISTS reconciliation_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recon_id VARCHAR(128) UNIQUE NOT NULL,
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  reference_number VARCHAR(40) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  ledger_amount_minor BIGINT NOT NULL CHECK (ledger_amount_minor >= 0),
  provider_amount_minor BIGINT,
  ledger_status VARCHAR(24) NOT NULL,
  provider_status VARCHAR(24) NOT NULL,
  reconciliation_state VARCHAR(32) NOT NULL
    CHECK (reconciliation_state IN ('MATCHED', 'AMOUNT_MISMATCH', 'STATUS_MISMATCH', 'MISSING_ON_PROVIDER', 'PENDING_PROVIDER_CONFIRM')),
  notes TEXT,
  checked_by_uid VARCHAR(128) NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. audit_logs (immutable security & administrative trail)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_id VARCHAR(128) UNIQUE NOT NULL,
  actor_uid VARCHAR(128) NOT NULL,
  actor_email VARCHAR(200) NOT NULL,
  actor_role VARCHAR(40) NOT NULL,
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(40) NOT NULL,
  target_id VARCHAR(128) NOT NULL,
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'FAILED')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. system_settings (IPS operational guardrails & global settings)
CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value_json JSONB NOT NULL,
  updated_by_uid VARCHAR(128) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ips_tx_sender ON transactions (sender_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ips_tx_status ON transactions (canonical_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ips_ledger_tx ON ledger_entries (transaction_id);
CREATE INDEX IF NOT EXISTS idx_ips_attempts_tx ON transaction_attempts (transaction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ips_recon_state ON reconciliation_records (reconciliation_state, checked_at DESC);
