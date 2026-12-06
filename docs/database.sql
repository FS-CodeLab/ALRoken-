-- RUKN WALLET 2026 – Complete PostgreSQL Reference Schema (Modular Monolith)
-- Precision: BIGINT minor units (agorot/cents/fils) — NO FLOAT for money.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users & Identity
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(40) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  pin_attempts SMALLINT NOT NULL DEFAULT 0,
  pin_locked_until TIMESTAMPTZ,
  kyc_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  role VARCHAR(32) NOT NULL DEFAULT 'CITIZEN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customer_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  first_name VARCHAR(60) NOT NULL,
  father_name VARCHAR(60) NOT NULL,
  grandfather_name VARCHAR(60),
  family_name VARCHAR(60) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  birth_date DATE NOT NULL,
  gender VARCHAR(10) NOT NULL,
  city VARCHAR(60) NOT NULL,
  district VARCHAR(60),
  address VARCHAR(200),
  email VARCHAR(200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE identity_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id),
  national_id VARCHAR(30) UNIQUE NOT NULL,
  verified_at TIMESTAMPTZ
);

CREATE TABLE phone_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  phone_e164 VARCHAR(20) UNIQUE NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ
);

CREATE TABLE otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 VARCHAR(20) NOT NULL,
  purpose VARCHAR(32) NOT NULL,
  otp_hmac CHAR(64) NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  consumed BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kyc_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(24) NOT NULL DEFAULT 'UNDER_REVIEW',
  reviewer_id UUID REFERENCES users(id),
  reviewer_note TEXT,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kyc_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kyc_case_id UUID NOT NULL REFERENCES kyc_cases(id),
  doc_type VARCHAR(24) NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Wallets & Double-Entry Ledger
CREATE TABLE wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  account_number VARCHAR(32) NOT NULL,
  wallet_number VARCHAR(32) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD')),
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  UNIQUE (user_id, currency)
);

CREATE TABLE wallet_balances (
  wallet_id UUID PRIMARY KEY REFERENCES wallets(id),
  personal_available_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_available_minor >= 0),
  personal_reserved_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_reserved_minor >= 0),
  personal_pending_minor BIGINT NOT NULL DEFAULT 0 CHECK (personal_pending_minor >= 0),
  aid_available_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_available_minor >= 0),
  aid_restricted_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_restricted_minor >= 0),
  aid_reserved_minor BIGINT NOT NULL DEFAULT 0 CHECK (aid_reserved_minor >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number VARCHAR(40) UNIQUE NOT NULL,
  idempotency_key VARCHAR(128) UNIQUE NOT NULL,
  tx_type VARCHAR(32) NOT NULL,
  currency CHAR(3) NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  total_debit_minor BIGINT NOT NULL,
  fee_rule_snapshot VARCHAR(200),
  funding_source_id VARCHAR(128),
  lineage_classification VARCHAR(24) NOT NULL,
  status VARCHAR(24) NOT NULL,
  reversal_of_tx_id UUID REFERENCES ledger_transactions(id),
  actor_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  posted_at TIMESTAMPTZ
);

CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_id UUID NOT NULL REFERENCES ledger_transactions(id),
  account_code VARCHAR(60) NOT NULL,
  owner_user_id UUID,
  direction VARCHAR(6) NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  currency CHAR(3) NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  balance_after_minor BIGINT NOT NULL CHECK (balance_after_minor >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Aid Programs, Corporate Account, Merchants, Cash Agents, Audit & Outbox
CREATE TABLE aid_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  funder_name VARCHAR(160) NOT NULL,
  funding_source_id VARCHAR(128) NOT NULL,
  currency CHAR(3) NOT NULL,
  total_funding_minor BIGINT NOT NULL,
  disbursed_minor BIGINT NOT NULL DEFAULT 0,
  beneficiary_cap_minor BIGINT NOT NULL DEFAULT 0,
  allow_transfer BOOLEAN NOT NULL DEFAULT FALSE,
  allow_cash_withdrawal BOOLEAN NOT NULL DEFAULT FALSE,
  allow_merchant_purchase BOOLEAN NOT NULL DEFAULT TRUE,
  classification_after_transfer VARCHAR(16) NOT NULL DEFAULT 'RESTRICTED',
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE cash_agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(140) NOT NULL,
  agent_code VARCHAR(30) UNIQUE NOT NULL,
  city VARCHAR(60) NOT NULL,
  liquidity_ils_minor BIGINT NOT NULL DEFAULT 0 CHECK (liquidity_ils_minor >= 0),
  settlement_due_minor BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
);

CREATE TABLE cash_withdrawals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  agent_id UUID NOT NULL REFERENCES cash_agents(id),
  currency CHAR(3) NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (fee_minor = 0),
  code_hash CHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID,
  actor_role VARCHAR(32) NOT NULL,
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(40) NOT NULL,
  target_id VARCHAR(128) NOT NULL,
  reason TEXT,
  outcome VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
