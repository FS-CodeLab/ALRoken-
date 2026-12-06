# دليل الربط الآمن والتشغيلي مع محفظة جوال بي (Jawwal Pay Official API)

> **ملاحظة حاسمة**: استبدل كافة العناوين التوضيحية (`PARTNER-GATEWAY.EXAMPLE.INVALID`) بالعناوين الرسمية المسلمة لك في حزمة التاجر المعتمدة من **Jawwal Pay** قبل التفعيل الإنتاجي.

---

## 1. المتطلبات المسبقة قبل التفعيل (Onboarding Checklist)
احصل من فريق Jawwal Pay على الحزمة الرسمية التالية:
1. **رابط الإرسال الرسمي (Transfer API Endpoint)** بصيغة `https://...` (Production / Sandbox).
2. **رابط التحقق من حساب المستلم (Verify Recipient Endpoint)** بصيغة `https://...` (اختياري؛ في حال عدم توفره يستخدم الجسر فحص جاهزية الاتصال).
3. **معرّف التاجر / الشريك (`Merchant / Partner ID`)** إن كان البروتوكول يطلبه في ترويسة `X-Merchant-Id`.
4. **مفتاح المصادقة (`API Key` أو `Bearer Token`)**.
5. **سر التوقيع (`HMAC-SHA256 Secret`)** إن اعتمدت البوابة توقيع الطلبات.
6. **طريقة المصادقة المعتمدة** في عقدك:
   - `HMAC_SHA256`: يرسل `Authorization: Bearer <API_KEY>` + ترويسة التوقيع `X-Rukn-Signature` + `X-Rukn-Timestamp` + `X-Merchant-Id` (اختياري).
   - `BEARER`: يرسل `Authorization: Bearer <API_KEY>` + `X-Merchant-Id` (اختياري).
   - `API_KEY_HEADER`: يرسل المفتاح في ترويسة مخصصة (مثل `X-Api-Key` أو `X-Partner-Key`) + `X-Merchant-Id` (اختياري).

---

## 2. متغيرات البيئة على الخادم (`.env`)
لا تضع هذه القيم في واجهة العميل أو Git. أضفها في بيئة الخادم فقط:

```bash
JAWWALPAY_API_URL=https://YOUR_OFFICIAL_JAWWALPAY_HOST/v1/transfers
JAWWALPAY_VERIFY_URL=https://YOUR_OFFICIAL_JAWWALPAY_HOST/v1/recipients/verify
JAWWALPAY_MERCHANT_ID=YOUR_OFFICIAL_MERCHANT_ID
JAWWALPAY_API_KEY=YOUR_OFFICIAL_API_KEY
JAWWALPAY_HMAC_SECRET=YOUR_OFFICIAL_HMAC_SECRET
JAWWALPAY_AUTH_MODE=HMAC_SHA256
JAWWALPAY_HEADER_NAME=X-Api-Key
```

---

## 3. صيغة الترويسات والتوقيع الرقمي الصادرة من خادم الركن
عند كل عملية تحقق أو تحويل، يولّد الخادم الترويسات التالية في `/server/externalWalletBridge.ts`:

```http
Content-Type: application/json; charset=utf-8
Accept: application/json
Accept-Language: ar
User-Agent: RUKN-WALLET-API-BRIDGE/2026.2
X-Rukn-Timestamp: 1764758400
Idempotency-Key: idem_ext_1764758400000_ab12c
X-Merchant-Id: <JAWWALPAY_MERCHANT_ID>
Authorization: Bearer <JAWWALPAY_API_KEY>
X-Rukn-Signature: <hex(hmac_sha256(JAWWALPAY_HMAC_SECRET, "{timestampSec}.{rawJsonBody}"))>
```

### معادلة حساب التوقيع (`HMAC-SHA256`)
```text
payloadToSign = `${X-Rukn-Timestamp}.${rawRequestBodyJson}`
X-Rukn-Signature = HMAC_SHA256(secret = JAWWALPAY_HMAC_SECRET, message = payloadToSign).hex()
```

---

## 4. عقود الطلب والاستجابة المتوقعة (JSON Contracts)

### أ) فحص حساب المستلم (`POST verifyEndpoint`)
**الطلب الصادر من الركن:**
```json
{
  "recipientIdentifier": "0599123456",
  "mobileNumber": "0599123456",
  "accountNumber": "0599123456",
  "receiverAccount": "0599123456",
  "currency": "ILS",
  "sourceSystem": "RUKN_WALLET"
}
```
**الاستجابة المتوقعة (HTTP 200):**
```json
{
  "success": true,
  "recipientName": "الاسم المعتمد في جوال بي",
  "status": "VERIFIED"
}
```

### ب) تنفيذ الحوالة الصادرة (`POST apiEndpoint`)
**الطلب الصادر من الركن:**
```json
{
  "sourceSystem": "RUKN_WALLET",
  "referenceNumber": "EXT-20261203-1234",
  "idempotencyKey": "idem_ext_1764758400000_ab12c",
  "merchantId": "YOUR_OFFICIAL_MERCHANT_ID",
  "sender": {
    "accountNumber": "RKN-10023456",
    "displayName": "اسم المرسل"
  },
  "recipient": {
    "walletIdentifier": "0599123456"
  },
  "amountMinor": 10000,
  "amount": "100.00",
  "currency": "ILS",
  "note": "تحويل عبر جسر الركن الرسمي",
  "timestamp": "2026-12-03T10:00:00.000Z"
}
```
**الاستجابة المتوقعة عند القبول (HTTP 200 / 201):**
```json
{
  "transactionId": "JWP-TX-99887766",
  "status": "SETTLED"
}
```

---

## 5. خطوات التفعيل من لوحة المشرف العام (Admin Portal)
1. افتح تبويب **مركز التكاملات والمحافظ (Integrations)** في بوابة الإدارة.
2. اختر بطاقة **محفظة جوال بي – Jawwal Pay (`JWP`)**.
3. أدخل رابط التحويل الرسمي (`HTTPS`)، ورابط فحص المستلم (إن وجد)، و`Merchant ID`، و`API Key`، و`HMAC Secret`، والعمولة المعتمدة.
4. اضغط **حفظ واختبار الاتصال المباشر (API Ping)**.
5. بعد ظهور الحالة **`CONNECTED`**، يمكنك تفعيل زر الإتاحة للمواطنين ليظهر خيار التحويل إلى **جوال بي** تلقائياً في تطبيق المواطن.
