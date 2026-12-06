# مرجع واجهات البرمجة – RUKN WALLET API 2026

جميع مسارات `/api/*` الحساسة محمية بالتحقق من `Firebase ID Token` في الترويسة `Authorization: Bearer <token>`، وفحص `Same-Origin CSRF`، وتقييد المعدل `Rate Limiting`.

## 1. مسارات الأمان والمصادقة الثنائية
- `GET /api/security/vault-inventory` — قائمة البيانات الوصفية للخزنة (بدون أي قيم سرية).
- `GET /api/security/overview` — ملخص حالة الخزنة وحماية التخمين (`Brute-Force`) و`2FA`.
- `POST /api/security/2fa/setup` — إنشاء سر `TOTP RFC-6238` ورابط `otpauth://`.
- `POST /api/security/2fa/verify` — التحقق من رمز 6 أرقام وتفعيل `2FA`.
- `POST /api/security/auth-failure-check` & `/auth-failure-record` & `/auth-failure-clear` — حماية الدخول من القفل بعد 5 محاولات.

## 2. مسارات إدارة الجلسات والأجهزة
- `POST /api/sessions/register` — تسجيل أو تحديث جلسة الجهاز الحالية والتحقق من إصدار الجلسة.
- `GET /api/sessions` — استعراض جلسات المستخدم أو جميع الجلسات للمدير.
- `POST /api/sessions/revoke-all` — إنهاء جميع الجلسات الفعالة (`تسجيل الخروج من جميع الأجهزة`) ورفع `sessionVersion`.

## 3. مسارات RUKN CONNECT & Webhooks
- `GET /api/connect/certificates` — فحص تاريخ انتهاء شهادات `X.509`.
- `POST /api/connect/adapters/configure` — حفظ محول جديد في الخزنة المشفرة `AES-256-GCM`.
- `POST /api/connect/adapters/test-step` — تنفيذ اختبار خطوة ذكي (`REACHABILITY`, `AUTH`, `INQUIRY`).
- `POST /api/webhooks/configure` — حفظ نقطة Webhook وسر HMAC في الخزنة.
- `POST /api/webhooks/test` — إرسال حمولة اختبار موقعة بـ `X-Rukn-Signature`.
- `POST /api/webhooks/verify-signature` — التحقق من توقيع `HMAC-SHA256` ومقاومة الإعادة الزمنية.

## 4. النسخ الاحتياطي والمراقبة
- `GET /api/backups` — فهرس النسخ الاحتياطية المشفرة.
- `POST /api/backups/create` — إنشاء نسخة احتياطية مشفرة `AES-256-GCM` مع بصمة `SHA-256`.
- `POST /api/backups/verify` — اختبار استعادة وفك تشفير ومطابقة `SHA-256`.
- `GET /api/backups/:backupId/download` — تنزيل الحزمة المشفرة بصيغة `.rukn.enc`.
- `GET /api/monitoring/metrics` — إحصاءات `API` الحية (زمن الاستجابة، الأخطاء، صحة الأنظمة).
