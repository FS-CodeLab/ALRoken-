-- =============================================================================
-- ALRUKN WALLET — UPDATE MAKER-CHECKER POLICY (ALLOW AUTHORIZED SELF-APPROVAL)
-- Migration: 007_allow_self_approval_with_permissions.sql
-- Purpose: Additive migration preserving ALL existing approval requests,
--          decisions, and immutable audit logs. Introduces explicit 4-permission
--          enforcement (CREATE_FINANCIAL_REQUEST, APPROVE_FINANCIAL_REQUEST,
--          REJECT_FINANCIAL_REQUEST, VIEW_APPROVAL_HISTORY) and removes the
--          self-approval prohibition when the actor holds approval permission.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.approval_role_permissions (
  role_name       TEXT NOT NULL,
  permission_code TEXT NOT NULL CHECK (
    permission_code IN (
      'CREATE_FINANCIAL_REQUEST',
      'APPROVE_FINANCIAL_REQUEST',
      'REJECT_FINANCIAL_REQUEST',
      'VIEW_APPROVAL_HISTORY'
    )
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_name, permission_code)
);

INSERT INTO public.approval_role_permissions (role_name, permission_code) VALUES
  ('SUPER_ADMIN',        'CREATE_FINANCIAL_REQUEST'),
  ('SUPER_ADMIN',        'APPROVE_FINANCIAL_REQUEST'),
  ('SUPER_ADMIN',        'REJECT_FINANCIAL_REQUEST'),
  ('SUPER_ADMIN',        'VIEW_APPROVAL_HISTORY'),
  ('FINANCE_MANAGER',    'CREATE_FINANCIAL_REQUEST'),
  ('FINANCE_MANAGER',    'APPROVE_FINANCIAL_REQUEST'),
  ('FINANCE_MANAGER',    'REJECT_FINANCIAL_REQUEST'),
  ('FINANCE_MANAGER',    'VIEW_APPROVAL_HISTORY'),
  ('FINANCE_OFFICER',    'CREATE_FINANCIAL_REQUEST'),
  ('FINANCE_OFFICER',    'VIEW_APPROVAL_HISTORY'),
  ('ASSISTANCE_MANAGER', 'CREATE_FINANCIAL_REQUEST'),
  ('ASSISTANCE_MANAGER', 'VIEW_APPROVAL_HISTORY'),
  ('AUDITOR',            'VIEW_APPROVAL_HISTORY')
ON CONFLICT (role_name, permission_code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.has_approval_permission(p_role TEXT, p_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.approval_role_permissions
    WHERE role_name = p_role AND permission_code = p_permission
  );
$$;

-- Update trigger: enforce explicit permission (NO self-approval prohibition)
CREATE OR REPLACE FUNCTION public.enforce_maker_checker_dual_control()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_req public.financial_approval_requests%ROWTYPE;
  v_needed_perm TEXT;
BEGIN
  SELECT * INTO v_req
  FROM public.financial_approval_requests
  WHERE id = NEW.request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الاعتماد غير موجود: %', NEW.request_id;
  END IF;

  v_needed_perm := CASE
    WHEN NEW.decision = 'REJECTED' THEN 'REJECT_FINANCIAL_REQUEST'
    ELSE 'APPROVE_FINANCIAL_REQUEST'
  END;

  IF NOT public.has_approval_permission(NEW.checker_role, v_needed_perm) THEN
    RAISE EXCEPTION 'الدور % لا يمتلك صلاحية %', NEW.checker_role, v_needed_perm;
  END IF;

  IF v_req.status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION 'لا يمكن اعتماد أو رفض طلب في الحالة الحالية: %', v_req.status;
  END IF;

  IF NEW.request_payload_hash <> v_req.request_payload_hash THEN
    RAISE EXCEPTION 'بصمة بيانات الطلب غير مطابقة لوقت المراجعة. أعد إرسال الطلب للمراجعة.';
  END IF;

  NEW.payload_version := v_req.payload_version;
  RETURN NEW;
END;
$$;

-- Update integrity trigger: count all valid distinct approvals (including authorized creator)
CREATE OR REPLACE FUNCTION public.protect_approval_request_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'يُمنع تعديل معرف منشئ الطلب (created_by)';
  END IF;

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

-- Update atomic decision function: enforce explicit permissions and policy limits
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
  v_needed_perm   TEXT;
  v_self_approved BOOLEAN;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'قرار غير صالح: %', p_decision;
  END IF;

  v_needed_perm := CASE
    WHEN p_decision = 'REJECTED' THEN 'REJECT_FINANCIAL_REQUEST'
    ELSE 'APPROVE_FINANCIAL_REQUEST'
  END;

  IF NOT public.has_approval_permission(p_checker_role, v_needed_perm) THEN
    RAISE EXCEPTION 'الدور % لا يمتلك صلاحية %', p_checker_role, v_needed_perm;
  END IF;

  SELECT * INTO v_req
  FROM public.financial_approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الاعتماد غير موجود';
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

  v_self_approved := (v_req.created_by = p_checker_id);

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
      AND request_payload_hash = v_req.request_payload_hash;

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
     jsonb_build_object('stage', v_stage, 'required_approvers', v_req.required_approvers, 'self_approved', v_self_approved));

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'status', v_new_status,
    'stage', v_stage,
    'required_approvers', v_req.required_approvers,
    'self_approved', v_self_approved
  );
END;
$$;

-- Update RLS policies: check explicit permissions, remove self-approval restriction
ALTER TABLE public.approval_role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS arp_select_authenticated ON public.approval_role_permissions;
CREATE POLICY arp_select_authenticated ON public.approval_role_permissions
  FOR SELECT USING (
    auth.role() = 'service_role'
    OR public.has_approval_permission(auth.jwt() ->> 'role', 'VIEW_APPROVAL_HISTORY')
  );

DROP POLICY IF EXISTS fa_insert_checker_only ON public.financial_approvals;
CREATE POLICY fa_insert_checker_only ON public.financial_approvals
  FOR INSERT WITH CHECK (
    auth.role() = 'service_role'
    OR (
      checker_id = auth.uid()
      AND (
        (decision = 'APPROVED' AND public.has_approval_permission(auth.jwt() ->> 'role', 'APPROVE_FINANCIAL_REQUEST'))
        OR (decision = 'REJECTED' AND public.has_approval_permission(auth.jwt() ->> 'role', 'REJECT_FINANCIAL_REQUEST'))
      )
      AND EXISTS (
        SELECT 1 FROM public.financial_approval_requests r
        WHERE r.id = request_id
          AND r.status = 'PENDING_REVIEW'
          AND r.request_payload_hash = request_payload_hash
      )
    )
  );
