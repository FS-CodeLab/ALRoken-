-- =============================================================================
-- NABD CASH V2 – Additive Database Migration (012)
-- Advanced Financial Management, Citizens 360°, Restrictions, Safe Deletion,
-- Virtual Multi-Currency Cards, Zero-Fee Internal Transfers, Aid Programs,
-- Excel Deduplication, Official PDF Statements & QR Verification, Branding.
-- NON-DESTRUCTIVE: Preserves all tables and records from migrations 001..011.
-- =============================================================================

-- 1. Comprehensive Citizen Directory (Strict Unique National ID & E.164 Phone)
CREATE TABLE IF NOT EXISTS public.nabd_citizens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT UNIQUE,
  customer_code TEXT NOT NULL UNIQUE,
  wallet_number TEXT NOT NULL UNIQUE,
  full_name_quad TEXT NOT NULL,
  national_id_raw TEXT NOT NULL,
  national_id_normalized TEXT NOT NULL UNIQUE,
  phone_raw TEXT NOT NULL,
  phone_e164 TEXT NOT NULL UNIQUE,
  email TEXT,
  date_of_birth DATE,
  address TEXT,
  governorate TEXT,
  avatar_url TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'FROZEN', 'TEMPORARILY_PAUSED', 'DISABLED', 'ANONYMIZED')
  ),
  has_active_aid BOOLEAN NOT NULL DEFAULT FALSE,
  internal_admin_notes TEXT,
  pii_anonymized_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nabd_citizens_wallet ON public.nabd_citizens (wallet_number);
CREATE INDEX IF NOT EXISTS idx_nabd_citizens_status ON public.nabd_citizens (status);
CREATE INDEX IF NOT EXISTS idx_nabd_citizens_name ON public.nabd_citizens (full_name_quad);

-- 2. Citizen Profile Edit History (Immutable Audit)
CREATE TABLE IF NOT EXISTS public.nabd_citizen_profile_edits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id UUID NOT NULL REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  actor_uid TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  changed_fields JSONB NOT NULL DEFAULT '{}'::JSONB,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Account Freeze & Financial Restrictions (Backend-Enforced, Non-Destructive)
CREATE TABLE IF NOT EXISTS public.nabd_account_restrictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id UUID NOT NULL REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  restriction_type TEXT NOT NULL CHECK (
    restriction_type IN ('FULL', 'TRANSFERS', 'WITHDRAWAL', 'PURCHASE', 'DEPOSIT', 'TEMPORARY')
  ),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  reason_internal TEXT NOT NULL,
  citizen_safe_message TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  applied_by_uid TEXT NOT NULL,
  applied_by_role TEXT NOT NULL,
  lifted_by_uid TEXT,
  lifted_reason TEXT,
  lifted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nabd_restrictions_active ON public.nabd_account_restrictions (citizen_id, active);

-- 4. Multi-Stage Safe Citizen Account Deletion Records (Preserves Financial Ledger!)
CREATE TABLE IF NOT EXISTS public.nabd_account_deletions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id UUID NOT NULL REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  deletion_mode TEXT NOT NULL CHECK (deletion_mode IN ('SOFT_DISABLE', 'PII_ERASURE')),
  status TEXT NOT NULL DEFAULT 'EXECUTED' CHECK (status IN ('BLOCKED', 'PENDING_APPROVAL', 'EXECUTED')),
  requested_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  reauth_verified BOOLEAN NOT NULL DEFAULT FALSE,
  reason TEXT NOT NULL,
  blocker_scan_report JSONB NOT NULL DEFAULT '{}'::JSONB,
  backup_snapshot_ref TEXT NOT NULL,
  deleted_fields JSONB NOT NULL DEFAULT '[]'::JSONB,
  retained_fields JSONB NOT NULL DEFAULT '["ledger_entries","transactions","statements","audit_logs"]'::JSONB,
  retention_reason TEXT NOT NULL DEFAULT 'Legal, tax & immutable double-entry accounting retention requirement',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Virtual Multi-Currency Cards (ILS, USD, JOD, EGP)
CREATE TABLE IF NOT EXISTS public.nabd_virtual_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id UUID REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  card_holder_name TEXT NOT NULL,
  card_number_enc TEXT NOT NULL,
  masked_pan TEXT NOT NULL,
  last4 TEXT NOT NULL,
  expiry_mm_yy TEXT NOT NULL,
  cvv_enc TEXT NOT NULL,
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  daily_limit_minor BIGINT NOT NULL DEFAULT 200000,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (
    status IN ('REQUESTED', 'ACTIVE', 'FROZEN', 'CANCELLED')
  ),
  issued_by_uid TEXT,
  issued_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nabd_cards_user ON public.nabd_virtual_cards (user_id, currency);

-- 6. Fees & Commissions Rules (Internal Citizen Transfer Locked to 0.00!)
CREATE TABLE IF NOT EXISTS public.nabd_fee_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code TEXT NOT NULL UNIQUE,
  op_type TEXT NOT NULL CHECK (
    op_type IN (
      'INTERNAL_TRANSFER',
      'EXTERNAL_TRANSFER',
      'DEPOSIT',
      'WITHDRAWAL',
      'SERVICE_PURCHASE',
      'MERCHANT_PAYMENT',
      'PAYMENT_GATEWAY',
      'CARD_TOPUP',
      'CARD_PURCHASE'
    )
  ),
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  service_id TEXT,
  category_slug TEXT,
  merchant_id TEXT,
  percent_bps INTEGER NOT NULL DEFAULT 0 CHECK (percent_bps >= 0 AND percent_bps <= 5000),
  fixed_minor BIGINT NOT NULL DEFAULT 0 CHECK (fixed_minor >= 0),
  min_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_minor >= 0),
  max_minor BIGINT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  note_ar TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_internal_transfer_zero_fee CHECK (
    op_type <> 'INTERNAL_TRANSFER' OR (percent_bps = 0 AND fixed_minor = 0 AND min_minor = 0)
  )
);

-- Seed mandatory zero-fee internal transfer rules for all 4 currencies
INSERT INTO public.nabd_fee_rules (rule_code, op_type, currency, percent_bps, fixed_minor, min_minor, note_ar)
VALUES
  ('INTERNAL_ILS_FREE', 'INTERNAL_TRANSFER', 'ILS', 0, 0, 0, 'التحويل الداخلي بين محافظ نبض كاش مجاني بالكامل (0.00)'),
  ('INTERNAL_USD_FREE', 'INTERNAL_TRANSFER', 'USD', 0, 0, 0, 'التحويل الداخلي بين محافظ نبض كاش مجاني بالكامل (0.00)'),
  ('INTERNAL_JOD_FREE', 'INTERNAL_TRANSFER', 'JOD', 0, 0, 0, 'التحويل الداخلي بين محافظ نبض كاش مجاني بالكامل (0.00)'),
  ('INTERNAL_EGP_FREE', 'INTERNAL_TRANSFER', 'EGP', 0, 0, 0, 'التحويل الداخلي بين محافظ نبض كاش مجاني بالكامل (0.00)')
ON CONFLICT (rule_code) DO NOTHING;

-- 7. Aid Programs, Beneficiaries (Strict Unique ID & Phone), and Disbursements (No Double Payout!)
CREATE TABLE IF NOT EXISTS public.nabd_aid_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  aid_type TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  default_amount_minor BIGINT NOT NULL CHECK (default_amount_minor > 0),
  budget_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (budget_total_minor >= 0),
  budget_disbursed_minor BIGINT NOT NULL DEFAULT 0 CHECK (budget_disbursed_minor >= 0),
  funding_source TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_uid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.nabd_beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id UUID REFERENCES public.nabd_aid_programs (id) ON DELETE RESTRICT,
  citizen_id UUID REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  full_name_quad TEXT NOT NULL,
  national_id_raw TEXT NOT NULL,
  national_id_normalized TEXT NOT NULL UNIQUE,
  phone_raw TEXT NOT NULL,
  phone_e164 TEXT NOT NULL UNIQUE,
  governorate TEXT,
  address TEXT,
  family_size INTEGER NOT NULL DEFAULT 1,
  aid_type TEXT NOT NULL,
  approved_amount_minor BIGINT NOT NULL CHECK (approved_amount_minor >= 0),
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  program_name TEXT,
  reference_no TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (
    status IN (
      'REGISTERED',
      'UNDER_REVIEW',
      'ELIGIBLE',
      'APPROVED',
      'DISBURSING',
      'DISBURSED',
      'REJECTED',
      'CANCELLED'
    )
  ),
  import_batch_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.nabd_aid_disbursements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id UUID NOT NULL REFERENCES public.nabd_aid_programs (id) ON DELETE RESTRICT,
  beneficiary_id UUID NOT NULL REFERENCES public.nabd_beneficiaries (id) ON DELETE RESTRICT,
  citizen_id UUID REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  ledger_reference TEXT NOT NULL UNIQUE,
  disbursed_by_uid TEXT NOT NULL,
  disbursed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_program_beneficiary_single_payout UNIQUE (program_id, beneficiary_id)
);

-- 8. Official Account Statements & Public QR Verification
CREATE TABLE IF NOT EXISTS public.nabd_statements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_number TEXT NOT NULL UNIQUE,
  verification_code TEXT NOT NULL UNIQUE,
  citizen_id UUID REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL,
  wallet_number TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('ILS', 'USD', 'JOD', 'EGP')),
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  opening_minor BIGINT NOT NULL,
  total_credit_minor BIGINT NOT NULL,
  total_debit_minor BIGINT NOT NULL,
  closing_minor BIGINT NOT NULL,
  tx_count INTEGER NOT NULL,
  statement_mode TEXT NOT NULL DEFAULT 'DETAILED' CHECK (statement_mode IN ('SUMMARY', 'DETAILED')),
  include_stamp BOOLEAN NOT NULL DEFAULT TRUE,
  include_signature BOOLEAN NOT NULL DEFAULT TRUE,
  issued_by_uid TEXT NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_statement_math CHECK (closing_minor = opening_minor + total_credit_minor - total_debit_minor)
);

-- 9. Citizen Document Center
CREATE TABLE IF NOT EXISTS public.nabd_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id UUID REFERENCES public.nabd_citizens (id) ON DELETE RESTRICT,
  doc_type TEXT NOT NULL CHECK (
    doc_type IN (
      'ACCOUNT_STATEMENT',
      'DEPOSIT_RECEIPT',
      'WITHDRAWAL_RECEIPT',
      'TRANSFER_RECEIPT',
      'AID_RECEIPT',
      'KYC_DOCUMENT',
      'ADMIN_DOCUMENT'
    )
  ),
  title_ar TEXT NOT NULL,
  reference_no TEXT,
  file_mime TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  uploaded_by_uid TEXT NOT NULL,
  visible_to_citizen BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Official System Branding & Transparent PNG Stamp Settings
CREATE TABLE IF NOT EXISTS public.nabd_system_branding (
  id TEXT PRIMARY KEY DEFAULT 'default',
  company_name_ar TEXT NOT NULL DEFAULT 'نبض كاش',
  company_name_en TEXT NOT NULL DEFAULT 'NABD CASH',
  logo_url TEXT NOT NULL DEFAULT '/assets/aistudio/57057648-4e48-483b-a9a9-7118a9d07e13_031836c8.png',
  official_stamp_png_data_url TEXT,
  official_signature_label_ar TEXT NOT NULL DEFAULT 'الإدارة المالية المعتمدة – نبض كاش',
  primary_color TEXT NOT NULL DEFAULT '#6D28D9',
  secondary_color TEXT NOT NULL DEFAULT '#0EA5E9',
  support_phone TEXT NOT NULL DEFAULT '0594344675',
  updated_by_uid TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.nabd_system_branding (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

-- Enable Row Level Security on all new V2 tables
ALTER TABLE public.nabd_citizens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_citizen_profile_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_account_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_account_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_virtual_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_fee_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_aid_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_beneficiaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_aid_disbursements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nabd_system_branding ENABLE ROW LEVEL SECURITY;

-- Add Realtime publication safely when Supabase realtime exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.nabd_notifications';
    EXCEPTION WHEN duplicate_object OR undefined_table THEN
      NULL;
    END;
    BEGIN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.nabd_statements';
    EXCEPTION WHEN duplicate_object OR undefined_table THEN
      NULL;
    END;
    BEGIN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.nabd_virtual_cards';
    EXCEPTION WHEN duplicate_object OR undefined_table THEN
      NULL;
    END;
  END IF;
END $$;
