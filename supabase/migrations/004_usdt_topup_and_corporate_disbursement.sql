-- ============================================================================
-- ALRUKN WALLET – Migration 004
-- USDT Top-Up Requests, Corporate USDT Disbursements & Admin Direct Top-Up
-- Atomic PostgreSQL Function (Double-Entry, Zero Float, Idempotent, RLS)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. User USDT Top-Up Sessions / Status Lifecycle
CREATE TABLE IF NOT EXISTS public.usdt_topup_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  network_code TEXT NOT NULL DEFAULT 'TRON_NILE' CHECK (network_code IN ('TRON_NILE', 'TRON_MAINNET')),
  token_contract TEXT NOT NULL,
  deposit_address TEXT NOT NULL,
  expected_amount NUMERIC(30, 6) CHECK (expected_amount IS NULL OR expected_amount > 0),
  received_amount NUMERIC(30, 6) CHECK (received_amount IS NULL OR received_amount >= 0),
  tx_hash TEXT UNIQUE,
  confirmations INTEGER NOT NULL DEFAULT 0,
  required_confirmations INTEGER NOT NULL DEFAULT 19,
  status TEXT NOT NULL DEFAULT 'WAITING_FOR_DEPOSIT'
    CHECK (status IN ('WAITING_FOR_DEPOSIT', 'CONFIRMING', 'COMPLETED', 'REJECTED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usdt_topup_sessions_user ON public.usdt_topup_sessions(user_id, created_at DESC);

-- 2. Corporate USDT Disbursements & Admin Direct Top-Ups (Internal Instant Ledger)
CREATE TABLE IF NOT EXISTS public.corporate_usdt_topup_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  flow_kind TEXT NOT NULL CHECK (flow_kind IN ('CORPORATE_DISBURSEMENT', 'ADMIN_DIRECT_TOPUP')),
  operation_type TEXT NOT NULL CHECK (operation_type IN (
    'CITIZEN_TOPUP',
    'EMPLOYEE_TOPUP',
    'MERCHANT_TOPUP',
    'COMPENSATION',
    'FINANCIAL_ASSISTANCE',
    'BONUS',
    'APPROVED_CORRECTION'
  )),
  funding_account_code TEXT NOT NULL DEFAULT 'ALRUKN_MAIN_TREASURY',
  recipient_user_id UUID NOT NULL,
  recipient_name TEXT NOT NULL,
  recipient_phone_masked TEXT,
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  fee_usdt NUMERIC(30, 6) NOT NULL DEFAULT 0 CHECK (fee_usdt = 0),
  program_id UUID,
  reason TEXT NOT NULL,
  proof_reference TEXT,
  internal_notes TEXT,
  requires_dual_approval BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (status IN ('PENDING_APPROVAL', 'EXECUTED', 'REJECTED', 'REVERSED')),
  balance_before_usdt NUMERIC(30, 6),
  balance_after_usdt NUMERIC(30, 6),
  corporate_balance_after_usdt NUMERIC(30, 6),
  maker_user_id UUID NOT NULL,
  checker_user_id UUID,
  reversal_reference TEXT,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  executed_at TIMESTAMPTZ,
  reversed_at TIMESTAMPTZ,
  CONSTRAINT chk_corp_usdt_maker_checker CHECK (
    NOT requires_dual_approval OR checker_user_id IS NULL OR checker_user_id <> maker_user_id
  )
);

CREATE INDEX IF NOT EXISTS idx_corp_usdt_req_recipient ON public.corporate_usdt_topup_requests(recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_corp_usdt_req_status ON public.corporate_usdt_topup_requests(status, created_at DESC);

-- 3. In-App Beneficiary Notifications
CREATE TABLE IF NOT EXISTS public.usdt_wallet_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  title_ar TEXT NOT NULL,
  body_ar TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  amount_usdt NUMERIC(30, 6) NOT NULL CHECK (amount_usdt > 0),
  operation_type TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usdt_notifications_user ON public.usdt_wallet_notifications(user_id, created_at DESC);

-- 4. Atomic Internal Corporate -> User USDT Credit Function (ZERO blockchain fee)
CREATE OR REPLACE FUNCTION public.execute_corporate_usdt_credit(
  p_request_id UUID,
  p_checker_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_req public.corporate_usdt_topup_requests%ROWTYPE;
  v_corp_avail NUMERIC(30, 6);
  v_user_before NUMERIC(30, 6);
  v_user_after NUMERIC(30, 6);
  v_corp_after NUMERIC(30, 6);
BEGIN
  -- Lock request row
  SELECT * INTO v_req
  FROM public.corporate_usdt_topup_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Disbursement request not found';
  END IF;

  -- Idempotent replay guard
  IF v_req.status = 'EXECUTED' THEN
    RETURN jsonb_build_object(
      'status', 'EXECUTED',
      'idempotent_replay', TRUE,
      'reference_number', v_req.reference_number
    );
  END IF;

  IF v_req.status <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'Request cannot be executed from status %', v_req.status;
  END IF;

  IF v_req.requires_dual_approval AND v_req.maker_user_id = p_checker_user_id THEN
    RAISE EXCEPTION 'Maker-Checker violation: creator cannot self-approve';
  END IF;

  -- Lock Corporate USDT Treasury balance
  SELECT available_balance INTO v_corp_avail
  FROM public.corporate_account_balances
  WHERE asset_code = 'USDT'
  FOR UPDATE;

  IF v_corp_avail IS NULL OR v_corp_avail < v_req.amount_usdt THEN
    RAISE EXCEPTION 'Insufficient corporate USDT treasury balance';
  END IF;

  -- Ensure & Lock User USDT balance
  INSERT INTO public.usdt_accounts (user_id, available_balance, locked_balance)
  VALUES (v_req.recipient_user_id, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT available_balance INTO v_user_before
  FROM public.usdt_accounts
  WHERE user_id = v_req.recipient_user_id
  FOR UPDATE;

  v_corp_after := v_corp_avail - v_req.amount_usdt;
  v_user_after := v_user_before + v_req.amount_usdt;

  IF v_corp_after < 0 THEN
    RAISE EXCEPTION 'Negative corporate balance prevented';
  END IF;

  -- Atomic debit corporate / credit user
  UPDATE public.corporate_account_balances
  SET available_balance = v_corp_after,
      updated_at = NOW()
  WHERE asset_code = 'USDT';

  UPDATE public.usdt_accounts
  SET available_balance = v_user_after,
      updated_at = NOW()
  WHERE user_id = v_req.recipient_user_id;

  -- Update request receipt
  UPDATE public.corporate_usdt_topup_requests
  SET status = 'EXECUTED',
      checker_user_id = p_checker_user_id,
      balance_before_usdt = v_user_before,
      balance_after_usdt = v_user_after,
      corporate_balance_after_usdt = v_corp_after,
      executed_at = NOW()
  WHERE id = p_request_id;

  -- Notify beneficiary
  INSERT INTO public.usdt_wallet_notifications (
    user_id, title_ar, body_ar, reference_number, amount_usdt, operation_type
  ) VALUES (
    v_req.recipient_user_id,
    'تم إضافة رصيد USDT إلى محفظتك',
    format('تمت إضافة %s USDT إلى محفظة الركن الخاصة بك (المرجع: %s)', v_req.amount_usdt, v_req.reference_number),
    v_req.reference_number,
    v_req.amount_usdt,
    v_req.operation_type
  );

  RETURN jsonb_build_object(
    'status', 'EXECUTED',
    'idempotent_replay', FALSE,
    'reference_number', v_req.reference_number,
    'balance_before_usdt', v_user_before,
    'balance_after_usdt', v_user_after,
    'corporate_balance_after_usdt', v_corp_after
  );
END;
$$;

-- 5. Row-Level Security (RLS)
ALTER TABLE public.usdt_topup_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corporate_usdt_topup_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usdt_wallet_notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "citizens_read_own_topup_sessions"
  ON public.usdt_topup_sessions FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "citizens_read_own_usdt_notifications"
  ON public.usdt_wallet_notifications FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "citizens_read_own_corporate_credits"
  ON public.corporate_usdt_topup_requests FOR SELECT
  USING (auth.uid() = recipient_user_id);
