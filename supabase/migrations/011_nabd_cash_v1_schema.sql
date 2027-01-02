-- ============================================================================
-- NABD CASH – نبض كاش (V1) — Migration 011: Complete 37-Table FinTech Schema
-- Strictly additive, idempotent, non-destructive PostgreSQL/Supabase migration.
-- Preserves all existing tables, rows, balances, and audit history.
-- Zero plaintext secrets, private keys, or provider credentials exposed to clients.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. profiles
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL DEFAULT '',
  phone_e164 TEXT UNIQUE,
  email TEXT,
  avatar_url TEXT,
  preferred_lang TEXT NOT NULL DEFAULT 'ar' CHECK (preferred_lang IN ('ar', 'en')),
  kyc_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (kyc_status IN ('NOT_SUBMITTED', 'PENDING', 'VERIFIED', 'REJECTED')),
  account_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE', 'FROZEN', 'SUSPENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. user_roles
CREATE TABLE IF NOT EXISTS user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'super_admin',
    'admin',
    'finance_manager',
    'services_manager',
    'provider_manager',
    'support_agent',
    'merchant',
    'citizen'
  )),
  permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  assigned_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, role)
);

-- 3. wallets
CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL CHECK (currency IN ('USD', 'ILS', 'JOD', 'EUR', 'USDT')),
  available_minor NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (available_minor >= 0),
  reserved_minor NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, currency)
);

-- 4. wallet_transactions (Immutable double-entry ledger — no UPDATE/DELETE by clients)
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no TEXT NOT NULL UNIQUE,
  wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  tx_type TEXT NOT NULL CHECK (tx_type IN (
    'DEPOSIT',
    'WITHDRAWAL',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'SERVICE_RESERVE',
    'SERVICE_CAPTURE',
    'SERVICE_RELEASE',
    'REFUND',
    'FEE',
    'COMMISSION',
    'ADJUSTMENT'
  )),
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  balance_before_minor NUMERIC(38,0) NOT NULL,
  balance_after_minor NUMERIC(38,0) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED', 'REQUIRES_REVIEW')),
  source TEXT NOT NULL,
  related_order_id UUID NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  description_ar TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. service_categories
CREATE TABLE IF NOT EXISTS service_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  icon_name TEXT NOT NULL DEFAULT 'Sparkles',
  sort_order INT NOT NULL DEFAULT 0,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. services (public catalog never exposes provider details)
CREATE TABLE IF NOT EXISTS services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES service_categories(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_ar TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  logo_url TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_visible_to_citizen BOOLEAN NOT NULL DEFAULT FALSE,
  readiness_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (readiness_status IN ('DRAFT', 'READY', 'PAUSED', 'INCOMPLETE')),
  min_amount_minor NUMERIC(38,0) NOT NULL DEFAULT 100,
  max_amount_minor NUMERIC(38,0) NOT NULL DEFAULT 1000000,
  estimated_delivery_ar TEXT NOT NULL DEFAULT 'فوري خلال ثوانٍ',
  commission_bps INT NOT NULL DEFAULT 0 CHECK (commission_bps >= 0 AND commission_bps <= 5000),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. service_packages
CREATE TABLE IF NOT EXISTS service_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_ar TEXT NOT NULL DEFAULT '',
  billing_type TEXT NOT NULL DEFAULT 'FIXED' CHECK (billing_type IN ('FIXED', 'USAGE_CREDIT', 'MONTHLY', 'ANNUAL', 'DIGITAL_CODE')),
  price_minor NUMERIC(38,0) NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. providers (STRICTLY ADMIN/BACKEND ONLY — NEVER readable by citizens)
CREATE TABLE IF NOT EXISTS providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  service_type TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  auth_type TEXT NOT NULL DEFAULT 'API_KEY' CHECK (auth_type IN ('API_KEY', 'BASIC', 'BEARER', 'OAUTH2', 'HMAC', 'NONE')),
  http_method TEXT NOT NULL DEFAULT 'POST' CHECK (http_method IN ('GET', 'POST', 'PUT', 'PATCH')),
  content_format TEXT NOT NULL DEFAULT 'JSON' CHECK (content_format IN ('JSON', 'XML', 'FORM')),
  custom_headers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_template_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  webhook_url TEXT NULL,
  timeout_ms INT NOT NULL DEFAULT 10000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 60000),
  retry_policy_json JSONB NOT NULL DEFAULT '{"maxRetries": 2, "backoffMs": 500}'::jsonb,
  mode TEXT NOT NULL DEFAULT 'SANDBOX' CHECK (mode IN ('SANDBOX', 'PRODUCTION')),
  status TEXT NOT NULL DEFAULT 'INCOMPLETE' CHECK (status IN ('ACTIVE', 'DISABLED', 'INCOMPLETE', 'TESTING', 'FAILED')),
  currency TEXT NOT NULL DEFAULT 'USD',
  provider_fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  profit_margin_bps INT NOT NULL DEFAULT 0,
  priority INT NOT NULL DEFAULT 100,
  last_test_status TEXT NOT NULL DEFAULT 'NOT_TESTED' CHECK (last_test_status IN ('NOT_TESTED', 'CONNECTED', 'FAILED', 'INCOMPLETE')),
  last_test_latency_ms INT NULL,
  last_test_error TEXT NULL,
  last_successful_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. provider_credentials (encrypted blobs only; backend service_role access only)
CREATE TABLE IF NOT EXISTS provider_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  credential_key TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  masked_hint TEXT NOT NULL DEFAULT '****',
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, credential_key)
);

-- 10. provider_services (supports primary + fallback multi-provider routing)
CREATE TABLE IF NOT EXISTS provider_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  external_service_code TEXT NOT NULL DEFAULT '',
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  priority INT NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  cost_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider_id, service_id)
);

-- 11. provider_transactions (backend only — never returned to citizens)
CREATE TABLE IF NOT EXISTS provider_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id UUID NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  order_id UUID NULL,
  external_ref TEXT NULL,
  http_status INT NULL,
  latency_ms INT NULL,
  request_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'REQUIRES_REVIEW')),
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. orders (citizen view selects ONLY public columns, never provider_id)
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  package_id UUID NULL REFERENCES service_packages(id) ON DELETE SET NULL,
  assigned_provider_id UUID NULL REFERENCES providers(id) ON DELETE SET NULL,
  target_identifier TEXT NOT NULL DEFAULT '',
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  total_minor NUMERIC(38,0) NOT NULL CHECK (total_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED', 'REQUIRES_REVIEW'
  )),
  idempotency_key TEXT NOT NULL UNIQUE,
  public_message_ar TEXT NOT NULL DEFAULT 'جاري تنفيذ طلبك عبر نبض كاش.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. order_status_history
CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  previous_status TEXT NULL,
  new_status TEXT NOT NULL,
  note_ar TEXT NOT NULL DEFAULT '',
  actor_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. payment_methods
CREATE TABLE IF NOT EXISTS payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  method_purpose TEXT NOT NULL CHECK (method_purpose IN ('WALLET_TOPUP', 'SERVICE_CHECKOUT', 'MERCHANT_COLLECTION', 'PAYOUT')),
  currency TEXT NOT NULL DEFAULT 'USD',
  fee_bps INT NOT NULL DEFAULT 0,
  fixed_fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  readiness_status TEXT NOT NULL DEFAULT 'INCOMPLETE' CHECK (readiness_status IN ('READY', 'SANDBOX', 'INCOMPLETE', 'DISABLED')),
  webhook_secret_ref TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. payment_transactions
CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no TEXT NOT NULL UNIQUE,
  user_id UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  payment_method_id UUID NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL CHECK (purpose IN ('WALLET_TOPUP', 'SERVICE_CHECKOUT', 'MERCHANT_COLLECTION', 'PAYOUT')),
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED')),
  external_tx_id TEXT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. merchant_accounts
CREATE TABLE IF NOT EXISTS merchant_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NULL REFERENCES profiles(id) ON DELETE SET NULL,
  business_name TEXT NOT NULL,
  merchant_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  allowed_services_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  commission_bps INT NOT NULL DEFAULT 150,
  max_tx_minor NUMERIC(38,0) NOT NULL DEFAULT 500000,
  rate_limit_per_min INT NOT NULL DEFAULT 60,
  webhook_url TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. merchant_api_keys (secret stored hashed/encrypted ONLY)
CREATE TABLE IF NOT EXISTS merchant_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL UNIQUE,
  secret_hash TEXT NOT NULL,
  masked_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  allowed_ips_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. merchant_payments
CREATE TABLE IF NOT EXISTS merchant_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchant_accounts(id) ON DELETE RESTRICT,
  reference_no TEXT NOT NULL UNIQUE,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED', 'FAILED')),
  idempotency_key TEXT NOT NULL,
  customer_ref TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (merchant_id, idempotency_key)
);

-- 19. merchant_webhooks
CREATE TABLE IF NOT EXISTS merchant_webhooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
  payment_id UUID NULL REFERENCES merchant_payments(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  target_url TEXT NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('PENDING', 'DELIVERED', 'FAILED')),
  http_status INT NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. crypto_networks
CREATE TABLE IF NOT EXISTS crypto_networks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL DEFAULT 'USDT',
  contract_address TEXT NULL,
  required_confirmations INT NOT NULL DEFAULT 19,
  is_testnet BOOLEAN NOT NULL DEFAULT FALSE,
  deposits_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  withdrawals_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  min_deposit_micro NUMERIC(38,0) NOT NULL DEFAULT 1000000,
  min_withdrawal_micro NUMERIC(38,0) NOT NULL DEFAULT 5000000,
  max_withdrawal_micro NUMERIC(38,0) NOT NULL DEFAULT 1000000000,
  network_fee_micro NUMERIC(38,0) NOT NULL DEFAULT 1000000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. usdt_wallets (zero private keys ever stored!)
CREATE TABLE IF NOT EXISTS usdt_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  network_code TEXT NOT NULL REFERENCES crypto_networks(code) ON DELETE RESTRICT,
  deposit_address TEXT NOT NULL UNIQUE,
  derivation_index INT NULL,
  available_micro NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (available_micro >= 0),
  locked_micro NUMERIC(38,0) NOT NULL DEFAULT 0 CHECK (locked_micro >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, network_code)
);

-- 22. crypto_transactions
CREATE TABLE IF NOT EXISTS crypto_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  network_code TEXT NOT NULL REFERENCES crypto_networks(code) ON DELETE RESTRICT,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('DEPOSIT', 'WITHDRAWAL', 'INTERNAL_IN', 'INTERNAL_OUT')),
  amount_micro NUMERIC(38,0) NOT NULL CHECK (amount_micro > 0),
  fee_micro NUMERIC(38,0) NOT NULL DEFAULT 0,
  txid TEXT NULL UNIQUE,
  to_address TEXT NULL,
  confirmations INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'CONFIRMING', 'COMPLETED', 'FAILED', 'REJECTED', 'REQUIRES_REVIEW')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 23. ai_providers
CREATE TABLE IF NOT EXISTS ai_providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  reseller_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  linked_provider_id UUID NULL REFERENCES providers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 24. ai_models
CREATE TABLE IF NOT EXISTS ai_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_provider_id UUID NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
  model_code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('CHAT', 'IMAGE', 'VIDEO', 'AUDIO', 'CODING', 'PRODUCTIVITY', 'API_CREDIT')),
  is_available_for_sale BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 25. ai_packages
CREATE TABLE IF NOT EXISTS ai_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ai_model_id UUID NOT NULL REFERENCES ai_models(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  plan_type TEXT NOT NULL CHECK (plan_type IN ('FIXED', 'USAGE_CREDIT', 'MONTHLY', 'ANNUAL')),
  price_minor NUMERIC(38,0) NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  delivery_mode TEXT NOT NULL DEFAULT 'LICENSE_OR_CREDIT',
  reseller_rights_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. ai_usage
CREATE TABLE IF NOT EXISTS ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  ai_package_id UUID NOT NULL REFERENCES ai_packages(id) ON DELETE RESTRICT,
  order_id UUID NULL REFERENCES orders(id) ON DELETE SET NULL,
  units_used NUMERIC(20,4) NOT NULL DEFAULT 0,
  units_total NUMERIC(20,4) NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 27. topup_requests
CREATE TABLE IF NOT EXISTS topup_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  payment_method_id UUID NULL REFERENCES payment_methods(id) ON DELETE SET NULL,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  proof_url TEXT NULL,
  reviewed_by UUID NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 28. withdrawal_requests
CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_no TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'REJECTED', 'CANCELLED')),
  reviewed_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 29. notifications
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  body_ar TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'SYSTEM' CHECK (kind IN ('TOPUP', 'ORDER', 'REFUND', 'PAYMENT', 'OFFER', 'SYSTEM', 'ADMIN')),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 30. support_tickets
CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_no TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  admin_reply TEXT NULL,
  assigned_to UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 31. audit_logs (append-only)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID NULL,
  actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NULL,
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 32. system_settings
CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 33. system_announcements
CREATE TABLE IF NOT EXISTS system_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title_ar TEXT NOT NULL,
  body_ar TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'CITIZENS', 'MERCHANTS', 'ADMINS')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 34. pricing_rules
CREATE TABLE IF NOT EXISTS pricing_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NULL REFERENCES services(id) ON DELETE CASCADE,
  rule_name TEXT NOT NULL,
  markup_bps INT NOT NULL DEFAULT 0,
  fixed_fee_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  min_profit_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 35. commissions
CREATE TABLE IF NOT EXISTS commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NULL REFERENCES orders(id) ON DELETE SET NULL,
  merchant_payment_id UUID NULL REFERENCES merchant_payments(id) ON DELETE SET NULL,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 36. refunds
CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NULL REFERENCES orders(id) ON DELETE SET NULL,
  payment_id UUID NULL REFERENCES payment_transactions(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  reason_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 37. reconciliation_records
CREATE TABLE IF NOT EXISTS reconciliation_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  ledger_total_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  external_total_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  delta_minor NUMERIC(38,0) NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('BALANCED', 'DISCREPANCY', 'PENDING_DATA')),
  notes TEXT NULL,
  checked_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast, safe queries
CREATE INDEX IF NOT EXISTS idx_wallet_tx_user_created ON wallet_transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_provider_tx_order ON provider_transactions (order_id);
CREATE INDEX IF NOT EXISTS idx_merchant_payments_merchant ON merchant_payments (merchant_id, created_at DESC);

-- Helper function: is current auth user an admin?
CREATE OR REPLACE FUNCTION public.nabd_is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles
    WHERE user_id = auth.uid()
      AND role IN ('super_admin', 'admin', 'finance_manager', 'services_manager', 'provider_manager', 'support_agent')
  );
$$;

-- Enable Row Level Security on ALL 37 tables
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE provider_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE crypto_networks ENABLE ROW LEVEL SECURITY;
ALTER TABLE usdt_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE crypto_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE topup_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE pricing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliation_records ENABLE ROW LEVEL SECURITY;

-- Citizen-isolated RLS Policies (idempotent via DROP POLICY IF EXISTS)
DROP POLICY IF EXISTS "profiles_self_read" ON profiles;
CREATE POLICY "profiles_self_read" ON profiles FOR SELECT USING (id = auth.uid() OR public.nabd_is_admin());
DROP POLICY IF EXISTS "profiles_self_update" ON profiles;
CREATE POLICY "profiles_self_update" ON profiles FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "wallets_self_read" ON wallets;
CREATE POLICY "wallets_self_read" ON wallets FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "wallet_tx_self_read" ON wallet_transactions;
CREATE POLICY "wallet_tx_self_read" ON wallet_transactions FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "categories_public_read" ON service_categories;
CREATE POLICY "categories_public_read" ON service_categories FOR SELECT USING (is_visible = TRUE OR public.nabd_is_admin());

DROP POLICY IF EXISTS "services_public_read" ON services;
CREATE POLICY "services_public_read" ON services FOR SELECT USING ((is_active = TRUE AND is_visible_to_citizen = TRUE) OR public.nabd_is_admin());

DROP POLICY IF EXISTS "packages_public_read" ON service_packages;
CREATE POLICY "packages_public_read" ON service_packages FOR SELECT USING (is_active = TRUE OR public.nabd_is_admin());

-- Strict isolation: providers / credentials / provider_services / provider_transactions denied to citizens!
DROP POLICY IF EXISTS "providers_admin_only" ON providers;
CREATE POLICY "providers_admin_only" ON providers FOR ALL USING (public.nabd_is_admin());
DROP POLICY IF EXISTS "provider_services_admin_only" ON provider_services;
CREATE POLICY "provider_services_admin_only" ON provider_services FOR ALL USING (public.nabd_is_admin());
DROP POLICY IF EXISTS "provider_tx_admin_only" ON provider_transactions;
CREATE POLICY "provider_tx_admin_only" ON provider_transactions FOR ALL USING (public.nabd_is_admin());
-- provider_credentials: ZERO client access (Edge Functions / service_role only)

DROP POLICY IF EXISTS "orders_self_read" ON orders;
CREATE POLICY "orders_self_read" ON orders FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "notifications_self_read" ON notifications;
CREATE POLICY "notifications_self_read" ON notifications FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());
DROP POLICY IF EXISTS "notifications_self_mark_read" ON notifications;
CREATE POLICY "notifications_self_mark_read" ON notifications FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "tickets_self_rw" ON support_tickets;
CREATE POLICY "tickets_self_rw" ON support_tickets FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());
DROP POLICY IF EXISTS "tickets_self_insert" ON support_tickets;
CREATE POLICY "tickets_self_insert" ON support_tickets FOR INSERT WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "audit_admin_read" ON audit_logs;
CREATE POLICY "audit_admin_read" ON audit_logs FOR SELECT USING (public.nabd_is_admin());

DROP POLICY IF EXISTS "merchant_isolation" ON merchant_accounts;
CREATE POLICY "merchant_isolation" ON merchant_accounts FOR SELECT USING (owner_user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "usdt_wallets_self_read" ON usdt_wallets;
CREATE POLICY "usdt_wallets_self_read" ON usdt_wallets FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "crypto_tx_self_read" ON crypto_transactions;
CREATE POLICY "crypto_tx_self_read" ON crypto_transactions FOR SELECT USING (user_id = auth.uid() OR public.nabd_is_admin());

DROP POLICY IF EXISTS "announcements_public_read" ON system_announcements;
CREATE POLICY "announcements_public_read" ON system_announcements FOR SELECT USING (is_active = TRUE OR public.nabd_is_admin());

-- Atomic Wallet Reservation RPC (prevents double-spend & negative balance)
CREATE OR REPLACE FUNCTION public.nabd_reserve_order_funds(
  p_wallet_id UUID,
  p_user_id UUID,
  p_amount_minor NUMERIC(38,0),
  p_currency TEXT,
  p_reference_no TEXT,
  p_idempotency_key TEXT,
  p_description_ar TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_avail NUMERIC(38,0);
BEGIN
  IF p_amount_minor <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  IF EXISTS (SELECT 1 FROM wallet_transactions WHERE idempotency_key = p_idempotency_key) THEN
    RETURN FALSE;
  END IF;

  SELECT available_minor INTO v_avail
  FROM wallets
  WHERE id = p_wallet_id AND user_id = p_user_id AND currency = p_currency AND status = 'ACTIVE'
  FOR UPDATE;

  IF v_avail IS NULL OR v_avail < p_amount_minor THEN
    RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
  END IF;

  UPDATE wallets
  SET available_minor = available_minor - p_amount_minor,
      reserved_minor = reserved_minor + p_amount_minor,
      updated_at = NOW()
  WHERE id = p_wallet_id;

  INSERT INTO wallet_transactions (
    reference_no, wallet_id, user_id, tx_type, amount_minor, currency,
    balance_before_minor, balance_after_minor, status, source, idempotency_key, description_ar
  ) VALUES (
    p_reference_no, p_wallet_id, p_user_id, 'SERVICE_RESERVE', p_amount_minor, p_currency,
    v_avail, v_avail - p_amount_minor, 'PROCESSING', 'NABD_ORDER', p_idempotency_key, p_description_ar
  );

  RETURN TRUE;
END;
$$;

-- Seed 6 official categories (idempotent)
INSERT INTO service_categories (slug, name_ar, name_en, icon_name, sort_order, is_visible)
VALUES
  ('telecom', 'شحن الاتصالات والإنترنت', 'Telecom & Internet', 'Smartphone', 1, TRUE),
  ('gaming', 'شحن الألعاب', 'Gaming Top-Up', 'Gamepad2', 2, TRUE),
  ('gift_cards', 'بطاقات التطبيقات والمتاجر', 'App & Store Cards', 'Gift', 3, TRUE),
  ('subscriptions', 'الاشتراكات الرقمية', 'Digital Subscriptions', 'Tv', 4, TRUE),
  ('ai_services', 'خدمات الذكاء الاصطناعي', 'AI Services', 'Sparkles', 5, TRUE),
  ('crypto_usdt', 'العملات الرقمية وUSDT', 'Crypto & USDT', 'Coins', 6, TRUE)
ON CONFLICT (slug) DO NOTHING;

-- Seed incomplete legacy integrations explicitly DISABLED (never exposed to citizens)
INSERT INTO providers (internal_name, code, service_type, base_url, status, last_test_status, last_test_error)
VALUES
  ('Jawwal Pay (Legacy)', 'legacy_jawwal_pay', 'PAYMENT', '', 'INCOMPLETE', 'INCOMPLETE', 'تكامل غير مكتمل — معطل ومخفي عن واجهة المواطن.'),
  ('PalPay (Legacy)', 'legacy_palpay', 'PAYMENT', '', 'INCOMPLETE', 'INCOMPLETE', 'تكامل غير مكتمل — معطل ومخفي عن واجهة المواطن.')
ON CONFLICT (code) DO NOTHING;
