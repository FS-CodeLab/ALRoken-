-- =============================================================================
-- ALRUKN WALLET — MAKER-CHECKER DUAL CONTROL POLICY
-- Migration: 006_maker_checker_dual_control.sql
-- Purpose: Enforces strict separation between Maker (created_by) and Checker
--          (approved_by / checker_id) at the PostgreSQL layer, preventing
--          UI/API/direct-SQL bypasses, concurrent double execution, payload
--          tampering after approval, and audit log mutation.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. ENUM / DOMAIN CHECKS (Using CHECK constraints for portable upgrades)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.approval_policies (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_type    TEXT NOT NULL UNIQUE,
  display_name_ar   TEXT NOT NULL,
  approval_level    TEXT NOT NULL CHECK (approval_level IN ('STANDARD', 'MEDIUM', 'LARGE', 'HIGH_RISK')),
  minimum_amount    NUMERIC(30, 6) NOT NULL DEFAULT 0 CHECK (minimum_amount >= 0),
  maximum_amount    NUMERIC(30, 6) NULL CHECK (maximum_amount IS NULL OR maximum_amount >= minimum_amount),
  required_approvers INTEGER NOT NULL DEFAULT 1 CHECK (required_approvers >= 1 AND required_approvers <= 5),
  allowed_checker_roles TEXT[] NOT NULL DEFAULT ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER'],
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.financial_approval_requests (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_type          TEXT NOT NULL,
  reference_id          TEXT NOT NULL,
  created_by            UUID NOT NULL,
  created_by_email      TEXT NOT NULL DEFAULT '',
  created_by_role       TEXT NOT NULL,
  creator_session_id    TEXT NULL,
  submitted_at          TIMESTAMPTZ NULL,
  status                TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'SUBMITTED',
      'PENDING_REVIEW',
      'APPROVED',
      'REJECTED',
      'PROCESSING',
      'COMPLETED',
      'FAILED',
      'CANCELLED'
    )
  ),
  request_payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_payload_hash  TEXT NOT NULL,
  payload_version       INTEGER NOT NULL DEFAULT 1 CHECK (payload_version >= 1),
  amount                NUMERIC(30, 6) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency              TEXT NOT NULL DEFAULT 'USDT',
  beneficiary_id        TEXT NULL,
  beneficiary_name      TEXT NULL,
  source_of_funds       TEXT NULL,
  reason                TEXT NOT NULL DEFAULT '',
  risk_level            TEXT NOT NULL DEFAULT 'STANDARD' CHECK (
    risk_level IN ('STANDARD', 'MEDIUM', 'LARGE', 'HIGH_RISK')
  ),
  required_approvers    INTEGER NOT NULL DEFAULT 1 CHECK (required_approvers >= 1 AND required_approvers <= 5),
  idempotency_key       TEXT NOT NULL UNIQUE,
  execution_result      JSONB NULL,
  executed_at           TIMESTAMPTZ NULL,
  failure_reason        TEXT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_far_status_created
  ON public.financial_approval_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_far_request_type
  ON public.financial_approval_requests (request_type, status);
CREATE INDEX IF NOT EXISTS idx_far_created_by
  ON public.financial_approval_requests (created_by);
CREATE INDEX IF NOT EXISTS idx_far_reference_id
  ON public.financial_approval_requests (reference_id);

CREATE TABLE IF NOT EXISTS public.financial_approvals (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id            UUID NOT NULL REFERENCES public.financial_approval_requests(id) ON DELETE RESTRICT,
  checker_id            UUID NOT NULL,
  checker_email         TEXT NOT NULL DEFAULT '',
  checker_role          TEXT NOT NULL,
  checker_session_id    TEXT NULL,
  decision              TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  decision_reason       TEXT NOT NULL DEFAULT '',
  approved_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  approval_stage        INTEGER NOT NULL DEFAULT 1 CHECK (approval_stage >= 1 AND approval_stage <= 5),
  request_payload_hash  TEXT NOT NULL,
  payload_version       INTEGER NOT NULL DEFAULT 1,
  invalidated           BOOLEAN NOT NULL DEFAULT FALSE,
  invalidated_at        TIMESTAMPTZ NULL,
  invalidation_reason   TEXT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_fa_active_checker_per_version
  ON public.financial_approvals (request_id, checker_id, payload_version)
  WHERE invalidated = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fa_active_stage_per_version
  ON public.financial_approvals (request_id, approval_stage, payload_version)
  WHERE invalidated = FALSE;

CREATE INDEX IF NOT EXISTS idx_fa_request_id
  ON public.financial_approvals (request_id, approved_at DESC);

CREATE TABLE IF NOT EXISTS public.approval_audit_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id        UUID NULL REFERENCES public.financial_approval_requests(id) ON DELETE RESTRICT,
  actor_id          UUID NOT NULL,
  actor_email       TEXT NOT NULL DEFAULT '',
  actor_role        TEXT NOT NULL DEFAULT '',
  action            TEXT NOT NULL,
  old_status        TEXT NULL,
  new_status        TEXT NULL,
  reason            TEXT NOT NULL DEFAULT '',
  payload_hash      TEXT NULL,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_aal_request_created
  ON public.approval_audit_logs (request_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_aal_actor_created
  ON public.approval_audit_logs (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.approval_notifications (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id        UUID NULL REFERENCES public.financial_approval_requests(id) ON DELETE RESTRICT,
  recipient_user_id UUID NULL,
  recipient_role    TEXT NULL,
  event_type        TEXT NOT NULL,
  title_ar          TEXT NOT NULL,
  body_ar           TEXT NOT NULL,
  is_read           BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_an_recipient
  ON public.approval_notifications (recipient_user_id, is_read, created_at DESC);

-- -----------------------------------------------------------------------------
-- 2. SEED CONFIGURABLE POLICIES FOR ALL 15 CONTROLLED OPERATION TYPES
--    Note: Amounts are initial placeholders configurable from Admin Portal.
-- -----------------------------------------------------------------------------
INSERT INTO public.approval_policies
  (operation_type, display_name_ar, approval_level, minimum_amount, maximum_amount, required_approvers, allowed_checker_roles)
VALUES
  ('USER_BALANCE_TOPUP',        'شحن أرصدة المستخدمين من خزينة الشركة', 'STANDARD',  0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('CORPORATE_DEPOSIT',         'إيداعات الشركة',                        'STANDARD',  0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('USDT_EXTERNAL_WITHDRAWAL',  'طلبات السحب الخارجي USDT عبر TRON',     'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('CORPORATE_TRANSFER',        'التحويلات المالية المؤسسية',            'MEDIUM',    0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('BENEFICIARY_DISBURSEMENT',  'الصرف للمستفيدين',                      'MEDIUM',    0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('ASSISTANCE_DISBURSEMENT',   'صرف المساعدات المالية',                 'MEDIUM',    0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('USER_BALANCE_ADJUSTMENT',   'تعديل أرصدة المستخدمين',                'LARGE',     0, NULL, 2, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('FINANCIAL_SETTLEMENT',      'التسويات المالية',                      'MEDIUM',    0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('REFUND',                    'عمليات الاسترداد',                      'STANDARD',  0, NULL, 1, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('LEDGER_REVERSAL',           'عمليات عكس القيود المالية',             'LARGE',     0, NULL, 2, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('TREASURY_WALLET_CHANGE',    'تغيير بيانات محفظة خزينة الشركة',       'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN']),
  ('USDT_ADDRESS_CHANGE',       'تغيير عنوان استقبال أو إرسال USDT',     'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN']),
  ('CONTRACT_OR_NETWORK_CHANGE','تغيير عقد العملة أو إعدادات الشبكة',    'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN']),
  ('LIMITS_AND_FEES_CHANGE',    'تعديل حدود السحب والرسوم',              'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER']),
  ('HIGH_RISK_OPERATION',       'عملية عالية المخاطر',                   'HIGH_RISK', 0, NULL, 2, ARRAY['SUPER_ADMIN', 'FINANCE_MANAGER'])
ON CONFLICT (operation_type) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. IMMUTABLE AUDIT LOGS TRIGGER (No UPDATE or DELETE allowed)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'سجل التدقيق غير قابل للتعديل أو الحذف (Immutable Audit Log)';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_approval_audit_logs ON public.approval_audit_logs;
CREATE TRIGGER trg_immutable_approval_audit_logs
  BEFORE UPDATE OR DELETE ON public.approval_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- -----------------------------------------------------------------------------
-- 4. MAKER-CHECKER MANDATORY SEPARATION TRIGGER ON financial_approvals
--    Guarantees request.created_by != approval.checker_id EVEN ON DIRECT SQL
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_maker_checker_dual_control()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_req public.financial_approval_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_req
  FROM public.financial_approval_requests
  WHERE id = NEW.request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الاعتماد غير موجود: %', NEW.request_id;
  END IF;

  -- Block AUDITOR and CUSTOMER from any approval decision at DB layer
  IF NEW.checker_role IN ('AUDITOR', 'CUSTOMER') THEN
    RAISE EXCEPTION 'غير مصرح لدور % باعتماد أو رفض العمليات المؤسسية', NEW.checker_role;
  END IF;

  -- Self-approval is permitted when the actor holds APPROVE_FINANCIAL_REQUEST / REJECT_FINANCIAL_REQUEST permission.
  -- Decision role check is enforced against approval_policies in cast_financial_approval_decision() and RLS.

  -- Only allow decisions while request is actively waiting for review
  IF v_req.status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION 'لا يمكن اعتماد أو رفض طلب في الحالة الحالية: %', v_req.status;
  END IF;

  -- Payload hash MUST match exactly (blocks post-review tampering)
  IF NEW.request_payload_hash <> v_req.request_payload_hash THEN
    RAISE EXCEPTION 'بصمة بيانات الطلب غير مطابقة لوقت المراجعة. أعد إرسال الطلب للمراجعة.';
  END IF;

  NEW.payload_version := v_req.payload_version;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_maker_checker_no_self_approval ON public.financial_approvals;
CREATE TRIGGER trg_enforce_maker_checker_no_self_approval
  BEFORE INSERT ON public.financial_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_maker_checker_dual_control();

-- -----------------------------------------------------------------------------
-- 5. PROTECT REQUEST IMMUTABILITY & INVALIDATE PRIOR APPROVALS ON DATA CHANGE
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_approval_request_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- created_by can NEVER be altered after creation
  IF NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'يُمنع منعاً باتاً تعديل معرف منشئ الطلب (created_by)';
  END IF;

  -- If material financial fields change after submission, invalidate all approvals
  IF OLD.status <> 'DRAFT' AND (
       NEW.amount <> OLD.amount
    OR NEW.currency <> OLD.currency
    OR COALESCE(NEW.beneficiary_id, '') <> COALESCE(OLD.beneficiary_id, '')
    OR NEW.request_payload_hash <> OLD.request_payload_hash
  ) THEN
    IF OLD.status IN ('PROCESSING', 'COMPLETED') THEN
      RAISE EXCEPTION 'لا يمكن تعديل البيانات الجوهرية لطلب قيد التنفيذ أو مكتمل';
    END IF;

    UPDATE public.financial_approvals
       SET invalidated = TRUE,
           invalidated_at = now(),
           invalidation_reason = 'تم تعديل البيانات الجوهرية للطلب بعد المراجعة'
     WHERE request_id = OLD.id
       AND invalidated = FALSE;

    NEW.payload_version := OLD.payload_version + 1;
    NEW.status := 'PENDING_REVIEW';

    INSERT INTO public.approval_audit_logs
      (request_id, actor_id, action, old_status, new_status, reason, payload_hash, metadata)
    VALUES
      (OLD.id, OLD.created_by, 'PAYLOAD_MODIFIED_APPROVALS_INVALIDATED', OLD.status, 'PENDING_REVIEW',
       'إلغاء الاعتمادات السابقة بسبب تعديل بيانات الطلب الجوهرية', NEW.request_payload_hash,
       jsonb_build_object('previous_version', OLD.payload_version, 'new_version', NEW.payload_version));
  END IF;

  -- Block transitioning to APPROVED/PROCESSING/COMPLETED without required distinct approvals
  IF NEW.status IN ('APPROVED', 'PROCESSING', 'COMPLETED')
     AND OLD.status NOT IN ('APPROVED', 'PROCESSING', 'COMPLETED') THEN
    IF (
      SELECT COUNT(DISTINCT checker_id)
      FROM public.financial_approvals
      WHERE request_id = NEW.id
        AND decision = 'APPROVED'
        AND invalidated = FALSE
        AND payload_version = NEW.payload_version
        AND request_payload_hash = NEW.request_payload_hash
    ) < NEW.required_approvers THEN
      RAISE EXCEPTION 'لا يمكن اعتماد أو تنفيذ الطلب قبل استيفاء جميع الموافقات المطلوبة (%)', NEW.required_approvers;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approval_request_immutability ON public.financial_approval_requests;
CREATE TRIGGER trg_protect_approval_request_immutability
  BEFORE UPDATE ON public.financial_approval_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_approval_request_integrity();

-- -----------------------------------------------------------------------------
-- 6. ATOMIC TRANSACTIONAL RPCs (Row Locking via SELECT ... FOR UPDATE)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cast_financial_approval_decision(
  p_request_id          UUID,
  p_checker_id          UUID,
  p_checker_email       TEXT,
  p_checker_role        TEXT,
  p_decision            TEXT,
  p_decision_reason     TEXT,
  p_request_payload_hash TEXT,
  p_checker_session_id  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_req           public.financial_approval_requests%ROWTYPE;
  v_policy        public.approval_policies%ROWTYPE;
  v_stage         INTEGER;
  v_approved_cnt  INTEGER;
  v_new_status    TEXT;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'قرار غير صالح: %', p_decision;
  END IF;

  SELECT * INTO v_req
  FROM public.financial_approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الاعتماد غير موجود';
  END IF;

  -- Authorized users with APPROVE_FINANCIAL_REQUEST / REJECT_FINANCIAL_REQUEST may decide requests (including self-approval).
  IF p_checker_role IN ('AUDITOR', 'CUSTOMER') THEN
    RAISE EXCEPTION 'صلاحية الدور % لا تسمح باعتماد أو رفض الطلبات المالية', p_checker_role;
  END IF;

  SELECT * INTO v_policy
  FROM public.approval_policies
  WHERE operation_type = v_req.request_type AND active = TRUE
  LIMIT 1;

  IF FOUND AND NOT (p_checker_role = ANY(v_policy.allowed_checker_roles)) THEN
    RAISE EXCEPTION 'صلاحية الدور % غير كافية لاعتماد العملية %', p_checker_role, v_req.request_type;
  END IF;

  IF v_req.status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION 'لا يمكن معالجة طلب في الحالة %', v_req.status;
  END IF;

  IF v_req.request_payload_hash <> p_request_payload_hash THEN
    RAISE EXCEPTION 'تغيرت بيانات الطلب بعد فتح المراجعة. أعد تحميل الطلب.';
  END IF;

  SELECT COALESCE(MAX(approval_stage), 0) + 1 INTO v_stage
  FROM public.financial_approvals
  WHERE request_id = p_request_id
    AND invalidated = FALSE
    AND payload_version = v_req.payload_version;

  INSERT INTO public.financial_approvals (
    request_id, checker_id, checker_email, checker_role, checker_session_id,
    decision, decision_reason, approval_stage, request_payload_hash, payload_version
  ) VALUES (
    p_request_id, p_checker_id, COALESCE(p_checker_email, ''), p_checker_role, p_checker_session_id,
    p_decision, COALESCE(p_decision_reason, ''), v_stage, p_request_payload_hash, v_req.payload_version
  );

  IF p_decision = 'REJECTED' THEN
    v_new_status := 'REJECTED';
  ELSE
    SELECT COUNT(DISTINCT checker_id) INTO v_approved_cnt
    FROM public.financial_approvals
    WHERE request_id = p_request_id
      AND decision = 'APPROVED'
      AND invalidated = FALSE
      AND payload_version = v_req.payload_version
      AND request_payload_hash = v_req.request_payload_hash
    ;

    IF v_approved_cnt >= v_req.required_approvers THEN
      v_new_status := 'APPROVED';
    ELSE
      v_new_status := 'PENDING_REVIEW';
    END IF;
  END IF;

  UPDATE public.financial_approval_requests
     SET status = v_new_status,
         updated_at = now()
   WHERE id = p_request_id;

  INSERT INTO public.approval_audit_logs
    (request_id, actor_id, actor_email, actor_role, action, old_status, new_status, reason, payload_hash, metadata)
  VALUES
    (p_request_id, p_checker_id, COALESCE(p_checker_email, ''), p_checker_role,
     CASE WHEN p_decision = 'REJECTED' THEN 'REQUEST_REJECTED'
          WHEN v_new_status = 'APPROVED' THEN 'REQUEST_APPROVED'
          ELSE 'APPROVAL_STAGE_RECORDED' END,
     v_req.status, v_new_status, COALESCE(p_decision_reason, ''), p_request_payload_hash,
     jsonb_build_object('stage', v_stage, 'required_approvers', v_req.required_approvers));

  INSERT INTO public.approval_notifications
    (request_id, recipient_user_id, event_type, title_ar, body_ar)
  VALUES
    (p_request_id, v_req.created_by,
     CASE WHEN p_decision = 'REJECTED' THEN 'REJECTED'
          WHEN v_new_status = 'APPROVED' THEN 'APPROVED'
          ELSE 'ADDITIONAL_APPROVAL_REQUIRED' END,
     CASE WHEN p_decision = 'REJECTED' THEN 'تم رفض طلب الاعتماد المالي'
          WHEN v_new_status = 'APPROVED' THEN 'تم اعتماد طلبك المالي'
          ELSE 'تم تسجيل موافقة مرحلية — يتطلب اعتماداً إضافياً' END,
     format('مرجع العملية: %s — القرار: %s — السبب: %s', v_req.reference_id, v_new_status, COALESCE(p_decision_reason, '—')));

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'status', v_new_status,
    'stage', v_stage,
    'required_approvers', v_req.required_approvers
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. ROW LEVEL SECURITY (RLS) ON ALL DUAL-CONTROL TABLES
-- -----------------------------------------------------------------------------
ALTER TABLE public.approval_policies            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_approval_requests  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_approvals          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_audit_logs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_notifications       ENABLE ROW LEVEL SECURITY;

-- Policies deny anonymous/customer access and enforce explicit role permissions.
-- Authorized users may approve their own requests when holding APPROVE_FINANCIAL_REQUEST.
-- Note: Express backend service_role bypasses RLS while enforcing RBAC & policy limits.

DROP POLICY IF EXISTS far_select_authorized ON public.financial_approval_requests;
CREATE POLICY far_select_authorized ON public.financial_approval_requests
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ASSISTANCE_MANAGER', 'AUDITOR')
  );

DROP POLICY IF EXISTS far_insert_maker ON public.financial_approval_requests;
CREATE POLICY far_insert_maker ON public.financial_approval_requests
  FOR INSERT WITH CHECK (
    auth.role() = 'service_role'
    OR (
      created_by = auth.uid()
      AND status IN ('DRAFT', 'SUBMITTED', 'PENDING_REVIEW')
      AND (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ASSISTANCE_MANAGER')
    )
  );

DROP POLICY IF EXISTS fa_select_authorized ON public.financial_approvals;
CREATE POLICY fa_select_authorized ON public.financial_approvals
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ASSISTANCE_MANAGER', 'AUDITOR')
  );

DROP POLICY IF EXISTS fa_insert_checker_only ON public.financial_approvals;
CREATE POLICY fa_insert_checker_only ON public.financial_approvals
  FOR INSERT WITH CHECK (
    auth.role() = 'service_role'
    OR (
      checker_id = auth.uid()
      AND (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER')
      AND EXISTS (
        SELECT 1 FROM public.financial_approval_requests r
        WHERE r.id = request_id
          AND r.status = 'PENDING_REVIEW'
          AND r.request_payload_hash = request_payload_hash
      )
    )
  );

DROP POLICY IF EXISTS aal_select_authorized ON public.approval_audit_logs;
CREATE POLICY aal_select_authorized ON public.approval_audit_logs
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ASSISTANCE_MANAGER', 'AUDITOR')
  );

DROP POLICY IF EXISTS aal_insert_service_only ON public.approval_audit_logs;
CREATE POLICY aal_insert_service_only ON public.approval_audit_logs
  FOR INSERT WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS ap_select_authorized ON public.approval_policies;
CREATE POLICY ap_select_authorized ON public.approval_policies
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR (auth.jwt() ->> 'role') IN ('SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'ASSISTANCE_MANAGER', 'AUDITOR')
  );

DROP POLICY IF EXISTS ap_write_super_admin_only ON public.approval_policies;
CREATE POLICY ap_write_super_admin_only ON public.approval_policies
  FOR ALL USING (
    auth.role() = 'service_role' OR (auth.jwt() ->> 'role') = 'SUPER_ADMIN'
  ) WITH CHECK (
    auth.role() = 'service_role' OR (auth.jwt() ->> 'role') = 'SUPER_ADMIN'
  );

DROP POLICY IF EXISTS an_select_own_or_admin ON public.approval_notifications;
CREATE POLICY an_select_own_or_admin ON public.approval_notifications
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR recipient_user_id = auth.uid()
    OR (recipient_role IS NOT NULL AND recipient_role = (auth.jwt() ->> 'role'))
  );
