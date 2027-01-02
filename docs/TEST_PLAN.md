# خطة اختبار التكامل المالي — EXTERNAL WALLET HUB TEST PLAN

تغطي هذه الخطة اختبارات القبول الأساسية لوحدة **مركز مزودات المحافظ الخارجية (`External Wallet Provider Hub`)** وموصل **`HawlPayAdapter`** وخدمة التحويلات الموحدة.

## 1. مبادئ الاختبار

- عدم استخدام بيانات إنتاجية أو أموال حقيقية أو نقاط نهاية غير رسمية.
- عزل تام بين `MockSandboxHawlPayAdapter` (`isMockSandbox: true`) والمسار الإنتاجي.
- تشغيل الاختبارات الآلية في الذاكرة (`:memory:` + `createInMemoryVaultBackend()`) دون تلويث بيئة التشغيل.

## 2. مصفوفة حالات الاختبار

| # | المجال | السيناريو | النتيجة المتوقعة |
| --- | --- | --- | --- |
| 1 | Fail-Closed (`HawlPayAdapter`) | استدعاء جميع الدوال الحية (`resolveBeneficiary`, `quoteTransfer`, `createTransfer`, `getTransferStatus`, `cancelTransfer`, `refundTransfer`, `reconcileTransactions`) | إطلاق `HawlPayNotConfiguredError` برمز `HAWLPAY_NOT_CONFIGURED` |
| 2 | Fail-Closed Webhook | استدعاء `verifyWebhook` و`healthCheck` على `HawlPayAdapter` | `verifyWebhook === false` و`healthCheck.ok === false` |
| 3 | Registry | تسجيل مزود، استرجاعه بحروف صغيرة/كبيرة، منع التكرار | ينجح الاسترجاع غير الحساس للحالة ويرفض التسجيل المكرر |
| 4 | Transfer Service | `quoteTransfer` ثم `createTransfer` مرتين بنفس `idempotencyKey` | إرجاع نفس السجل، وبقاء الحالة `pending_provider` (لا تثبيت متفائل) |
| 5 | Timeout Safety | حدوث مهلة اتصال / خطأ شبكة أثناء `createTransfer` | تحويل الحالة إلى `review_required` مع عدم اعتبارها فاشلة أو ناجحة نهائياً |
| 6 | RBAC | محاولة تعديل مزود أو تفعيله بدور `CUSTOMER_SUPPORT` | رفض العملية بخطأ صلاحيات (`403`) |
| 7 | Production Gate | محاولة تفعيل `ACTIVE` دون اجتياز Sandbox أو موافقة الامتثال أو رابط HTTPS أو الأسرار | رفض التفعيل وحفظ المزود خارج قائمة العملاء |
| 8 | Customer Isolation | طلب `listAvailableProvidersForCustomer()` | إخفاء `HAWLPAY` (`NOT_CONFIGURED`) وأي مزود `SANDBOX` أو معطل أو تحت الصيانة |
| 9 | Fees & Limits | إنشاء Quote لمبلغ أقل من الحد الأدنى / أعلى من الأقصى / فوق اليومي / عملة غير مدعومة | رفض واضح من الخادم وحساب الرسوم بدقة للمبالغ الصالحة |
| 10 | Quote Expiry | استخدام عرض سعر منتهي الصلاحية لتنفيذ تحويل | رفض التنفيذ |
| 11 | Full Lifecycle | تحقق مستفيد ← تسعير ← تنفيذ (مكرر Idempotent) ← استعلام (`pending_provider` ← `succeeded`) | انتقال آمن وموثّق للحالة وتسجيل `settledAtIso` بعد الاستعلام فقط |
| 12 | Cancel & Refund | إلغاء عملية قبل التسوية واسترجاع عملية بعد التسوية | تحول الأولى إلى `cancelled` والثانية إلى `reversed` |
| 13 | Webhook Security | Webhook معطل (`501`)، طابع زمني منتهي (`401`)، توقيع غير صالح (`401`)، توقيع HMAC-SHA256 صحيح (`200`)، حدث مكرر (`200 duplicate: true`)، مرجع غير موجود (`404`)، تعارض حالة (`202 review_required`) | مطابقة تامة لرموز HTTP وحالة السجل |
| 14 | Reconciliation | تشغيل المطابقة اليومية على عمليات متطابقة وأخرى غير متطابقة | دقة عدّادي `matchedCount` و`mismatchCount` |
| 15 | Internal Sandbox | تشغيل `runInternalSandboxSimulation` على `HAWLPAY` | وسم `isSandboxSimulation: true` وبقاء `HAWLPAY` مخفياً عن العملاء |

## 3. أوامر التحقق

```bash
npm test
npx tsc --noEmit
npm run build
```

## 4. فحوصات ما بعد النشر (Live Smoke Checks)

- `GET /api/health` → `200`
- `GET /api/v1/external-providers/available` (بدون توثيق) → `401`
- `GET /api/admin/external-providers` (بدون توثيق) → `401`
- `POST /api/v1/webhooks/providers/HAWLPAY` (غير موقّع / غير مفعّل) → `501` أو `401`
