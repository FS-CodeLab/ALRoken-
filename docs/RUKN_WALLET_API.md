# AL RUKN WALLET — Partner & Merchant API (`RUKN_WALLET`, v1)

واجهة برمجة التطبيقات الرسمية والمستقلة لمنظومة **AL RUKN WALLET (محفظة الركن)** لتمكين الشركاء والتجار والأنظمة الخارجية من الربط الآمن.

---

## 1. الإعدادات الأساسية
- **Provider ID:** `RUKN_WALLET`
- **Base URL:** `{{RUKN_API_BASE_URL}}` (مثال: `https://<your-domain>/api/v1`)
- **البروتوكول المعتمد:** `HTTPS` حصراً مع JSON UTF-8.
- **العملات المدعومة:** `ILS`, `USD`, `JOD`.

> **تنبيه أمني:** لا تُضمّن أبداً قيمة `Client Secret` في الشيفرة البرمجية للواجهة الأمامية (`VITE_*`) أو في متغيرات المتصفح. يتم توليد `Client Secret` على الخادم ويعرض **مرة واحدة فقط** عند إنشاء التطبيق أو تدوير المفتاح.

---

## 2. المصادقة (`OAuth 2.0 Client Credentials`)

### `POST /api/v1/oauth/token`
إصدار رمز وصول Bearer صالح لمدة ساعة (`3600s`).

**الطلب:**
```json
{
  "grant_type": "client_credentials",
  "client_id": "rk_live_...",
  "client_secret": "rk_sec_...",
  "scope": "wallet:read balance:read beneficiary:verify transfer:create transfer:read"
}
```

**الاستجابة (`200 OK`):**
```json
{
  "ok": true,
  "access_token": "<JWT_BEARER_TOKEN>",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "wallet:read balance:read ...",
  "provider_id": "RUKN_WALLET"
}
```

---

## 3. نقاط النهاية المعتمدة (`/api/v1/*`)

| المسار | الطريقة | الصلاحية (Scope) | الوصف |
| :--- | :--- | :--- | :--- |
| `/api/v1/health` | `GET` | عام | فحص جاهزية الخدمة والنسخة |
| `/api/v1/oauth/token` | `POST` | بيانات الشريك | إصدار رمز OAuth 2.0 Bearer |
| `/api/v1/wallet/info` | `GET` | `wallet:read` | بيانات حساب التاجر/الشريك |
| `/api/v1/wallet/balance` | `GET` | `balance:read` | أرصدة التسوية بالعملات الثلاث |
| `/api/v1/beneficiaries/verify` | `POST` | `beneficiary:verify` | التحقق من حساب المستفيد |
| `/api/v1/transfers` | `POST` | `transfer:create` | تنفيذ تحويل مالي (يتطلب `Idempotency-Key`) |
| `/api/v1/transfers/:reference` | `GET` | `transfer:read` | الاستعلام عن حالة التحويل المرجعي |
| `/api/v1/transactions` | `GET` | `transactions:read` | سجل العمليات المالي الخاص بالشريك |
| `/api/v1/payment-requests` | `POST` | `payment_requests:create` | إنشاء طلب دفع إلكتروني |
| `/api/v1/payment-requests/:reference` | `GET` | `wallet:read` | متابعة حالة طلب الدفع |
| `/api/v1/webhooks/registration` | `POST` | `wallet:read` | تسجيل رابط HTTPS Webhook مع مفتاح HMAC |

---

## 4. منع التكرار (`Idempotency-Key`)
يجب إرسال ترويسة `Idempotency-Key` فريدة لكل عملية `POST /api/v1/transfers`. عند إعادة إرسال نفس المفتاح بنفس الجلسة، يعيد الخادم نفس النتيجة الأصلية (`idempotentReplay: true`) دون أي خصم إضافي.

---

## 5. التحقق من توقيع Webhooks (`X-Rukn-Signature`)
كل إشعار Webhook صادر من الخادم يحمل ترويسة:
```
X-Rukn-Signature: t=<UNIX_SECONDS>,v1=<HMAC_SHA256_HEX>
```
ويُحسب التوقيع عبر `HMAC-SHA256(webhookSecret, "${timestamp}.${rawJsonBody}")` مع التحقق من نافذة الزمن (300 ثانية) لمنع هجمات الإعادة (Replay Attacks).
