# تقرير الفحص الأمني وضوابط الربط مع محفظة جوال بي (Jawwal Pay)

> **تنبيه إلزامي وفق وثيقة الفحص (`Jawwal Pay APK Audit Package`)**:  
> هذه الحزمة ليست حزمة اتصال جاهزة للإنتاج المباشر مع خادم غير موثّق. عناوين الخوادم الإنتاجية (Base URLs)، ومسارات النهايات البرمجية (Endpoint Paths)، وبيانات التاجر (Merchant ID / API Key / Signing Secret) **غير مثبتة من الفحص ولا يجوز تخمينها أو افتراضها**. يجب الحصول عليها حصراً من **فريق التكامل التجاري والتقني الرسمي لدى Jawwal Pay** بموجب اتفاقية شريك/تاجر رسمية.

---

## 1. ملخص نتائج الفحص الأمني
1. **عدم اعتماد مسارات مستخرجة بالتخمين**: أي روابط داخلية أو عناوين غير موثّقة بعقد API رسمي من جوال بي لا تُدرج في الإعدادات الافتراضية، وتبقى بوابة `rail_jawwalpay` في حالة **`UNCONFIGURED`** ومعطّلة عن المواطنين إلى أن يدخل المشرف العام الرابط الرسمي المعتمد ويفحصه فعلياً.
2. **حظر التضمين في المتصفح (Zero Client Secrets)**: لا يُسمح مطلقاً بتخزين `JAWWALPAY_API_KEY` أو `JAWWALPAY_HMAC_SECRET` أو `JAWWALPAY_MERCHANT_ID` داخل متصفح المواطن أو داخل مستندات Firestore العامة. تبقى كافة المفاتيح حصراً في ذاكرة الخادم الآمن (`server.ts` / متغيرات البيئة).
3. **إلزامية HTTPS وحماية SSRF**: يرفض جسر الربط في الخادم (`/server/externalWalletBridge.ts`) أي رابط لا يبدأ بـ `https://` أو يشير إلى عناوين محلية/داخلية (`localhost`, `127.0.0.1`, `10.x.x.x`, `172.16-31.x.x`, `192.168.x.x`, `169.254.x.x`).

---

## 2. نموذج الصلاحيات وعزل البيانات في RUKN WALLET
- **الكيان المسموح به في Firestore**: يقتصر مسار `external_wallet_rails/{railId}` و `external_transfers/{transferId}` على معرفين معتمدين فقط:
  - `rail_palpay`: محفظة بال بي (PalPay Mahfazati v1.0)
  - `rail_jawwalpay`: محفظة جوال بي (Jawwal Pay Official API)
- **صلاحية الإعداد والتفعيل**: محصورة بالمشرف العام (`SUPER_ADMIN` / `isAdmin()`) عبر قواعد `firestore.rules` ونقطة `/api/external-wallets/configure`.
- **تدفق التحويل المالي المضمون (Two-Phase Atomic Escrow + Auto-Refund)**:
  1. **المرحلة 1 (حجز الرصيد)**: تُنشأ معاملة في `ledger_transactions` بحالة `RESERVED` ويُخصم إجمالي المبلغ والعمولة من `personalAvailableMinor` إلى `personalReservedMinor` داخل معاملة Firestore ذرية.
  2. **المرحلة 2 (طلب API الرسمي)**: يرسل الخادم طلب `POST` موقّعاً بـ `HMAC-SHA256` مع `Idempotency-Key` و `X-Merchant-Id` (إن وجد) إلى بوابة جوال بي المعتمدة.
  3. **المرحلة 3 (التسوية أو الاسترداد التلقائي)**:
     - عند قبول جوال بي (HTTP 2xx): يُخصم المبلغ المحجوز نهائياً، وتُسجّل قيود القيد المزدوج (`USER_PERSONAL_WALLET` دائن/مدين مع `EXTERNAL_WALLET_CLEARING` و `COMPANY_FEE_REVENUE`) وتُحدث الحالة إلى `SETTLED`.
     - عند الرفض أو انقطاع الاتصال: تُعكس العملية ذرياً وتُعاد الأموال فوراً من `personalReservedMinor` إلى `personalAvailableMinor` وتُسجل بحالة `FAILED` دون ضياع أي مبالغ.
