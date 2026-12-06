# توثيق ومرجع بوابة جوال بي – نظام MPAY (احتفاظ داخلي آمن للمشرف)

> **حالة المستند:** مرجع فني خاص بالمشرف والربط البرمجي الخادمي (`JAWWALPAY_MPAY`)
> **حالة الاتصال الرسمي:** `HTTPS API: غير محسوم من الاستخراج الحالي` · `BASE URL: غير مؤكد`

---

## 1. ملخص التقرير المستخرج لبوابة جوال بي (Jawwal Pay / MPAY)

| البند الفني | القيمة / المرجع | ملاحظة أمنية وتشغيلية |
| :--- | :--- | :--- |
| **بوابة الدفع (Payment Gateway)** | `MPAY` | بروتوكول دفع متعدد المراحل (`Initiate/Create -> Confirm`) |
| **الشهادات المعتمدة (Certificates)** | `mpayNCEP.cer` · `mpaypublic.cer` | شهادات خادم/مفتاح عام للتوثيق والتحقق عبر طبقة TLS / الخادم |
| **معرّف مشروع التطبيق الخارجي (`JAWWALPAY_FIREBASE_PROJECT_ID`)** | `elnapay-80533` | موضوع في إعدادات ربط جوال بي فقط (`server.ts` / `.env.example` / لوحة المشرف) ولا يمس قاعدة بيانات محفظة الركن |
| **Android App ID (`JAWWALPAY_FIREBASE_APP_ID`)** | `1:640825097044:android:3f79ff28e0187a87e3a6c1` | مهيأ في مرجع ربط جوال بي على الخادم وفي لوحة المشرف |
| **OAuth Client ID (مرجعي)** | `640825097044-vr3blu05nj1sjfgilv0uve13bt9ehj84.apps.googleusercontent.com` | معرّف عميل Google للتطبيق المصدري |
| **Realtime DB & Storage (`JAWWALPAY_FIREBASE_DATABASE_URL` / `STORAGE_BUCKET`)** | `https://elnapay-80533.firebaseio.com` · `elnapay-80533.appspot.com` | عنوان قاعدة بيانات Firebase لتطبيق الهاتف (يمكن فحص وصوله من لوحة المشرف عبر `/api/jawwalpay/firebase-probe`)، ولا يُنفّذ عمليات دفع أو تحويل مالي |
| **مفتاح Firebase (`JAWWALPAY_FIREBASE_API_KEY`)** | `[SERVER ENV / VAULT ONLY — لا يُخزّن في الشيفرة]` | يُحفظ فقط في متغيرات الخادم أو يُدخل مقنّعاً عبر لوحة المشرف إلى خزنة الخادم |
| **HTTPS API / BASE URL (بوابة MPAY)** | **غير محسوم / غير مؤكد** | التحويل الفعلي يتطلب رابط `HTTPS` الرسمي لبوابة **MPAY** + `JAWWALPAY_API_KEY` + `Merchant ID`؛ ولا يُسمح بتخمين النطاق |

---

## 2. العمليات ونقاط النهاية الـ 14 لبوابة MPAY

تم تصنيف وربط جميع الرموز البرمجية الـ 14 في محرك جسر المحافظ (`/server/externalWalletBridge.ts`) تحت وضع البروتوكول **`JAWWALPAY_MPAY`**:

### أ. المصادقة وإعدادات الجلسة (Auth, Session & Config)
1. **`SIGN_IN_API`**: بدء تسجيل دخول جلسة التاجر/النظام لدى بوابة MPAY.
2. **`SIGN_IN_CHALLENGE_API`**: إتمام التحدي الأمني / OTP لجلسة MPAY.
3. **`SYS_CONFIG_API`**: جلب إعدادات النظام والصلاحيات وفحص جاهزية بوابة MPAY (مستخدم في الفحص الحي من لوحة المشرف).
4. **`ROOTS_TOKEN`**: إصدار أو تمرير رمز الجذر الأمني للجلسة (`X-ROOTS-TOKEN`) على الخادم فقط.

### ب. التحقق والاستعلام والتقارير (Verification & Inquiries)
5. **`VERIFY_MOBILE`**: التحقق من صحة وتفعيل رقم الجوال/الحساب لدى جوال بي قبل تنفيذ أي خصم أو تحويل.
6. **`PAYMENT_DETAILS`**: استعلام تفاصيل حالة معاملة دفع قائمة.
7. **`GetOpenInvoices`**: جلب الفواتير المفتوحة القابلة للسداد عبر البوابة.
8. **`TransactionsReport`**: سحب تقرير الحركات والتسويات من بوابة MPAY (مقصور على المشرفين).

### ج. أوامر الدفع والخدمات المالية (Payments & Value-Added Services)
9. **`InitiatePayment`**: المرحلة الأولى لتهيئة عملية الدفع وإصدار رمز المعاملة المبدئي (`paymentToken`).
10. **`CreatePayment`**: إنشاء أمر دفع / حوالة برمجياً في بوابة MPAY.
11. **`ConfirmPayment`**: المرحلة الثانية لتأكيد واعتماد الخصم المالي النهائي في بوابة MPAY.
12. **`PayBill`**: سداد الفواتير المعتمدة عبر البوابة.
13. **`MobileCashout`**: تنفيذ أوامر السحب النقدي عبر الجوال.
14. **`RefillTopup`**: شحن الرصيد والباقات عبر البوابة.

---

## 3. آلية العمل داخل منظومة محفظة الركن (`JAWWALPAY_MPAY`)

1. **العزل الكامل للأسرار والشهادات:**
   - تُحفظ مفاتيح `JAWWALPAY_API_KEY` و`JAWWALPAY_MPAY_ROOTS_TOKEN` و`JAWWALPAY_HMAC_SECRET` وشهادات `mpayNCEP.cer` / `mpaypublic.cer` بصيغة PEM في متغيرات البيئة على الخادم (`server.ts`) أو خزنة الخادم المؤقتة فقط، ولا تُكتب أبداً في المتصفح أو Firestore.
2. **منع التخمين والحماية من SSRF:**
   - يظل حقل `apiEndpoint` لمسار `rail_jawwalpay` فارغاً (`UNCONFIGURED`) حتى يعتمد المشرف رابط `https://...` الرسمي المؤكد.
   - أي محاولة لاستخدام `http://` غير مشفر أو عناوين الشبكة المحلية (`127.0.0.1`, `10.x`, `192.168.x`, `169.254.x`, `localhost`) تُرفض فوراً في `assertValidExternalHttpsUrl`.
3. **الحجز الذري والاسترداد التلقائي عند الفشل:**
   - **المرحلة 1 (Firestore Transaction):** خصم صافي المبلغ + الرسوم من `personalAvailableMinor` إلى `personalReservedMinor` وتسجيل `RESERVED` / `DISPATCHING`.
   - **المرحلة 2 (`JAWWALPAY_MPAY` عبر الخادم):**
     - استدعاء `InitiatePayment` (أو `CreatePayment` حسب المسار المختار) للحصول على `paymentToken`.
     - استدعاء `ConfirmPayment` مرفقاً بترويسات `X-Payment-Gateway: MPAY` و`X-ROOTS-TOKEN` و`X-Merchant-Id` و`X-Rukn-Signature` و`Idempotency-Key`.
   - **المرحلة 3 (التسوية أو الاسترداد الفوري):** تثبيت المعاملة `SETTLED` عند قبول بوابة MPAY، أو إعادة المبلغ المحجوز بالكامل آلياً إلى المواطن مع حالة `FAILED` / `REVERSED` عند أي رفض أو انتهاء مهلة.
4. **شهادات `mpayNCEP.cer` و`mpaypublic.cer`:**
   - يدعم المحرك التحقق من بصمة/صلاحية شهادات PEM المزوّدة عبر `JAWWALPAY_MPAY_PUBLIC_CERT_PEM` و`JAWWALPAY_MPAY_NCEP_CERT_PEM` عبر وحدة `node:crypto` (`X509Certificate`) قبل التفعيل الإنتاجي، دون تخزين أي ملفات ثنائية حساسة داخل المستودع العام.

---

## 4. مسار الدفع عبر إطار القبول (`Acceptance Iframe Path`)

تم ربط مسار الدفع المعتمد لصفحة الدفع داخل الإطار بالشكل التالي:

```text
<HTTPS_ORIGIN>/api/acceptance/iframes/{IframeID}?payment_token={PaymentKey}
```

### تسلسل إصدار `PaymentKey` على الخادم فقط:
1. **`POST /api/auth/tokens`**: مصادقة الخادم باستخدام `JAWWALPAY_API_KEY` للحصول على `auth_token`.
2. **`POST /api/ecommerce/orders`**: تسجيل أمر الدفع بالمبلغ (`amount_cents`) والعملة لإصدار `order_id`.
3. **`POST /api/acceptance/payment_keys`**: إصدار `PaymentKey` مرتبطاً بـ `order_id` و`JAWWALPAY_INTEGRATION_ID`.
4. **فتح الإطار الآمن:** بناء الرابط الموثّق عبر `buildAcceptanceIframePaymentUrl` بالمسار الدقيق `/api/acceptance/iframes/{IframeID}?payment_token={PaymentKey}` مع تطبيع نطاق `origin` لمنع تكرار `/api`، والتحقق من صلاحية `IframeID` و`HTTPS` قبل العرض.

