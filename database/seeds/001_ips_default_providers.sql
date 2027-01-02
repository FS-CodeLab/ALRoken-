-- =============================================================================
-- RUKN IPS ENGINE – Seed 001: Default IPS Providers & Ledger Chart of Accounts
-- Production-Only metadata (no fake credentials, no guessed unverified endpoints)
-- =============================================================================

INSERT INTO provider_connections (
  provider_id,
  display_name,
  display_name_ar,
  environment,
  enabled,
  readiness_status,
  base_url,
  base_url_verified,
  auth_scheme,
  timeout_ms,
  refund_supported,
  endpoint_map_json,
  last_test_message
) VALUES
(
  'maalchat_ips',
  'Maalchat IPS Gateway',
  'بوابة مال شات للتحويل الفوري (Maalchat IPS)',
  'PRODUCTION',
  FALSE,
  'MISSING_CREDENTIALS',
  'https://apiproduction.maalchat.ps/rest',
  FALSE,
  'API_KEY_HEADER',
  15000,
  FALSE,
  '{}'::jsonb,
  'بانتظار الوثائق الرسمية لمسارات REST Endpoints وبيانات اعتماد الإنتاج في خزينة الخادم.'
),
(
  'palpay_iburaq',
  'PalPay iBuraq IPS',
  'شبكة آي براق الفورية — PalPay iBuraq',
  'PRODUCTION',
  FALSE,
  'MISSING_CREDENTIALS',
  'https://mahfazatim2.palpay.ps/api/v1.0',
  FALSE,
  'BEARER',
  15000,
  TRUE,
  '{"healthPath":"/iBuraq/dashboardDetails","participantsPath":"/iBuraq/participants","verifyBeneficiaryPath":"/iBuraq/checkReceiverAccount","inquireTransactionPath":"/iBuraq/clientTransList","refundTransferPath":"/iBuraq/confirmRecallRequest"}'::jsonb,
  'مسارات iBuraq مستخرجة من تحليل APK وتتطلب مصادقة إنتاجية رسمية وتأكيد مسار التنفيذ.'
)
ON CONFLICT (provider_id) DO NOTHING;

INSERT INTO ledger_accounts (code, name_ar, name_en, account_type, currency) VALUES
('PERSONAL_AVAILABLE', 'رصيد المحفظة الشخصي المتاح', 'Citizen Personal Available', 'LIABILITY', 'ILS'),
('PERSONAL_RESERVED', 'حساب حجز التحويلات الفورية IPS', 'Citizen IPS Reserved Escrow', 'ESCROW', 'ILS'),
('IPS_SETTLEMENT_OUTBOUND', 'حساب تسوية شبكة IPS الصادرة', 'IPS Outbound Settlement Pool', 'ASSET', 'ILS'),
('CORP_COMMISSION_REVENUE', 'إيرادات عمولات التحويل الفوري IPS', 'Corporate IPS Commission Revenue', 'REVENUE', 'ILS'),
('PERSONAL_AVAILABLE_USD', 'رصيد المحفظة الشخصي المتاح USD', 'Citizen Personal Available USD', 'LIABILITY', 'USD'),
('PERSONAL_RESERVED_USD', 'حساب حجز التحويلات الفورية IPS USD', 'Citizen IPS Reserved Escrow USD', 'ESCROW', 'USD'),
('IPS_SETTLEMENT_OUTBOUND_USD', 'حساب تسوية شبكة IPS الصادرة USD', 'IPS Outbound Settlement Pool USD', 'ASSET', 'USD'),
('CORP_COMMISSION_REVENUE_USD', 'إيرادات عمولات التحويل الفوري IPS USD', 'Corporate IPS Commission Revenue USD', 'REVENUE', 'USD'),
('PERSONAL_AVAILABLE_JOD', 'رصيد المحفظة الشخصي المتاح JOD', 'Citizen Personal Available JOD', 'LIABILITY', 'JOD'),
('PERSONAL_RESERVED_JOD', 'حساب حجز التحويلات الفورية IPS JOD', 'Citizen IPS Reserved Escrow JOD', 'ESCROW', 'JOD'),
('IPS_SETTLEMENT_OUTBOUND_JOD', 'حساب تسوية شبكة IPS الصادرة JOD', 'IPS Outbound Settlement Pool JOD', 'ASSET', 'JOD'),
('CORP_COMMISSION_REVENUE_JOD', 'إيرادات عمولات التحويل الفوري IPS JOD', 'Corporate IPS Commission Revenue JOD', 'REVENUE', 'JOD')
ON CONFLICT (code) DO NOTHING;

INSERT INTO system_settings (setting_key, setting_value_json, updated_by_uid) VALUES
(
  'ips_engine_policy',
  '{"environment":"PRODUCTION","sandboxExecutionForbidden":true,"requireBeneficiaryVerification":true,"forbidAutoRetryOnUnknown":true,"requireInquiryBeforeSettlement":true,"strictIdempotency":true}'::jsonb,
  'SYSTEM_MIGRATION'
)
ON CONFLICT (setting_key) DO NOTHING;
