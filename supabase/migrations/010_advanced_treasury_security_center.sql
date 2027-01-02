-- ============================================================================
-- ALRUKN WALLET — Migration 010: Advanced Treasury Security Center
-- Strictly additive, non-destructive PostgreSQL/Supabase migration.
-- Preserves all existing tables, rows, users, balances, and ledger history.
-- Zero private keys or mnemonics are EVER stored in any table below.
-- ============================================================================

-- 1. Secure Key Vault Metadata (NO secret values stored here — metadata only)
CREATE TABLE IF NOT EXISTS secure_vault_metadata (
  key_name TEXT PRIMARY KEY
    CHECK (key_name IN (
      'TRONGRID_API_KEY',
      'TRON_NILE_API_KEY',
      'TRON_MAINNET_API_KEY',
      'TRON_HD_XPUB',
      'TRON_SIGNER_PROVIDER',
      'TRON_SIGNER_ENDPOINT',
      'TRON_SIGNER_SECRET'
    )),
  scope TEXT NOT NULL CHECK (scope IN ('SHARED', 'NILE', 'MAINNET', 'HD_WALLET', 'SIGNER')),
  status TEXT NOT NULL DEFAULT 'MISSING'
    CHECK (status IN ('CONFIGURED', 'MISSING', 'INVALID', 'CONNECTED', 'DISCONNECTED')),
  source TEXT NOT NULL DEFAULT 'NONE' CHECK (source IN ('VAULT', 'ENV', 'NONE')),
  error_code TEXT NULL,
  note_ar TEXT NULL,
  updated_by TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO secure_vault_metadata (key_name, scope, status, source)
VALUES
  ('TRONGRID_API_KEY', 'SHARED', 'MISSING', 'NONE'),
  ('TRON_NILE_API_KEY', 'NILE', 'MISSING', 'NONE'),
  ('TRON_MAINNET_API_KEY', 'MAINNET', 'MISSING', 'NONE'),
  ('TRON_HD_XPUB', 'HD_WALLET', 'MISSING', 'NONE'),
  ('TRON_SIGNER_PROVIDER', 'SIGNER', 'MISSING', 'NONE'),
  ('TRON_SIGNER_ENDPOINT', 'SIGNER', 'MISSING', 'NONE'),
  ('TRON_SIGNER_SECRET', 'SIGNER', 'MISSING', 'NONE')
ON CONFLICT (key_name) DO NOTHING;

-- 2. External Signer Status (tracks 7 non-sensitive probe flags)
CREATE TABLE IF NOT EXISTS tron_signer_status (
  id TEXT PRIMARY KEY DEFAULT 'GLOBAL',
  signer_provider_configured BOOLEAN NOT NULL DEFAULT FALSE,
  signer_endpoint_configured BOOLEAN NOT NULL DEFAULT FALSE,
  signer_secret_configured BOOLEAN NOT NULL DEFAULT FALSE,
  signer_connection_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED'
    CHECK (signer_connection_status IN ('CONNECTED', 'DISCONNECTED', 'NOT_CONFIGURED')),
  signer_public_key_verified BOOLEAN NOT NULL DEFAULT FALSE,
  signer_network_match BOOLEAN NOT NULL DEFAULT FALSE,
  signer_disabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_network TEXT NULL CHECK (last_network IN ('nile', 'mainnet')),
  last_challenge_nonce TEXT NULL,
  last_http_status INT NULL,
  detail_ar TEXT NULL,
  checked_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO tron_signer_status (id, signer_disabled)
VALUES ('GLOBAL', TRUE)
ON CONFLICT (id) DO NOTHING;

-- 3. Evidence-Backed Production Readiness Checks (6 gates)
CREATE TABLE IF NOT EXISTS tron_readiness_checks (
  check_key TEXT PRIMARY KEY
    CHECK (check_key IN (
      'nile_tests_passed',
      'signer_ready',
      'ownership_verified',
      'mainnet_contract_verified',
      'controlled_prod_test',
      'security_review'
    )),
  label_ar TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'INCOMPLETE'
    CHECK (state IN ('COMPLETED', 'INCOMPLETE', 'TESTING', 'FAILED')),
  evidence TEXT NULL,
  checked_by TEXT NULL,
  checked_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_completed_requires_evidence CHECK (state <> 'COMPLETED' OR (evidence IS NOT NULL AND length(trim(evidence)) > 0))
);

INSERT INTO tron_readiness_checks (check_key, label_ar, state)
VALUES
  ('nile_tests_passed', 'نجاح اختبارات شبكة Nile Testnet', 'INCOMPLETE'),
  ('signer_ready', 'ربط خدمة التوقيع الخارجي الحقيقية (TRON_SIGNER_*)', 'INCOMPLETE'),
  ('ownership_verified', 'إثبات ملكية محفظة RUKN Treasury', 'INCOMPLETE'),
  ('mainnet_contract_verified', 'التحقق من عقد USDT الرسمي على Mainnet', 'INCOMPLETE'),
  ('controlled_prod_test', 'نجاح اختبار تحويل إنتاجي مضبوط', 'INCOMPLETE'),
  ('security_review', 'مراجعة الصلاحيات وحماية المفاتيح والسيولة', 'INCOMPLETE')
ON CONFLICT (check_key) DO NOTHING;

-- 4. Treasury Ownership Proof Evidence
CREATE TABLE IF NOT EXISTS tron_treasury_ownership (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  network TEXT NOT NULL CHECK (network IN ('nile', 'mainnet')),
  treasury_address TEXT NOT NULL,
  challenge_nonce TEXT NOT NULL UNIQUE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_by TEXT NULL,
  verified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. External Withdrawal Settings (per-network snapshot, additive alongside 009)
CREATE TABLE IF NOT EXISTS external_withdrawal_settings (
  network TEXT PRIMARY KEY CHECK (network IN ('nile', 'mainnet')),
  external_withdrawals_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  external_withdrawals_emergency_stop BOOLEAN NOT NULL DEFAULT TRUE,
  approval_policy TEXT NOT NULL DEFAULT 'AUTO_WITH_RISK_CONTROLS'
    CHECK (approval_policy IN ('AUTO_WITH_RISK_CONTROLS', 'EXCEPTIONAL_MANUAL_REVIEW')),
  min_withdrawal_micro NUMERIC(38,0) NOT NULL DEFAULT 5000000,
  max_withdrawal_micro NUMERIC(38,0) NOT NULL DEFAULT 1000000000,
  daily_user_limit_micro NUMERIC(38,0) NOT NULL DEFAULT 2500000000,
  daily_treasury_limit_micro NUMERIC(38,0) NOT NULL DEFAULT 25000000000,
  network_fee_micro NUMERIC(38,0) NOT NULL DEFAULT 1000000,
  service_fee_micro NUMERIC(38,0) NOT NULL DEFAULT 500000,
  liquidity_reserve_ratio_bps INT NOT NULL DEFAULT 1000,
  required_confirmations INT NOT NULL DEFAULT 19,
  updated_by TEXT NULL,
  updated_reason TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO external_withdrawal_settings (network, external_withdrawals_enabled, external_withdrawals_emergency_stop, required_confirmations)
VALUES
  ('nile', FALSE, TRUE, 1),
  ('mainnet', FALSE, TRUE, 19)
ON CONFLICT (network) DO NOTHING;

-- 6. Immutable External Withdrawal & Security Audit Logs
CREATE TABLE IF NOT EXISTS external_withdrawal_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_uid TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ext_wd_audit_created
  ON external_withdrawal_audit_logs (created_at DESC);

-- 7. Quarantined TRON Integration Files Registry & Versioning (never auto-executed)
CREATE TABLE IF NOT EXISTS tron_integration_files (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  extension TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'TRONGRID_CONNECTION',
    'TRON_RPC',
    'USDT_TRC20_CONTRACT',
    'HD_WALLET_XPUB',
    'SECURE_SIGNER_HSM_MPC',
    'DEPOSIT_MONITOR',
    'EXTERNAL_WITHDRAWAL',
    'SQL_DATABASE',
    'BACKEND_API',
    'TESTS_DOCS'
  )),
  current_version INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'PENDING_SCAN' CHECK (status IN (
    'PENDING_SCAN',
    'SCANNING',
    'SCAN_PASSED',
    'SCAN_FAILED',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'ARCHIVED'
  )),
  link_state TEXT NOT NULL DEFAULT 'QUARANTINED' CHECK (link_state IN (
    'QUARANTINED',
    'READY_TO_LINK',
    'APPROVED_REFERENCE',
    'NOT_LINKED'
  )),
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sha256_hex TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_by_email TEXT NOT NULL,
  approved_by TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  rejection_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tron_integration_file_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id TEXT NOT NULL REFERENCES tron_integration_files(id) ON DELETE RESTRICT,
  version INT NOT NULL,
  sha256_hex TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key TEXT NOT NULL,
  status TEXT NOT NULL,
  findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  change_plan_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  uploaded_by TEXT NOT NULL,
  uploaded_by_email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (file_id, version)
);

CREATE TABLE IF NOT EXISTS tron_integration_file_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id TEXT NULL,
  file_name TEXT NULL,
  actor_uid TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_ar TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tron_int_file_audit_created
  ON tron_integration_file_audit_logs (created_at DESC);

-- 8. Row Level Security (deny-by-default for public/anon roles)
ALTER TABLE secure_vault_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_signer_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_readiness_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_treasury_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_withdrawal_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_withdrawal_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_integration_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_integration_file_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE tron_integration_file_audit_logs ENABLE ROW LEVEL SECURITY;
