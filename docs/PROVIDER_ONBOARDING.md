# دليل إدراج مزود محفظة خارجي جديد — PROVIDER ONBOARDING

يصف هذا الدليل الإجراءات الإلزامية لإدراج وتفعيل أي مزود محفظة أو بوابة دفع خارجية داخل **مركز مزودات المحافظ الخارجية (External Wallet Provider Hub)** في **RUKN WALLET**.

## 1. المتطلبات التعاقدية والأمنية قبل البدء

- [ ] اتفاقية تكامل رسمية وصلاحية الامتثال (Compliance Approval).
- [ ] وثائق API رسمية (OpenAPI / Swagger / Partner Manual) تشمل جميع المسارات ورموز الأخطاء.
- [ ] بيئة **Sandbox** مستقلة مفصولة تماماً عن Production.
- [ ] آلية مصادقة موثقة (`OAUTH2`, `HMAC`, `MTLS`, `API_KEY`).
- [ ] مواصفة Webhooks رسمية تتضمن خوارزمية التوقيع (HMAC-SHA256 أو ما يعادلها)، طابع زمني لمنع Replay Attack، ومعرف حدث فريد (`providerEventId`).
- [ ] قواعد Idempotency الرسمية (مدة الاحتفاظ وسلوك إعادة الطلب).
- [ ] جدول الرسوم والحدود اليومية/الشهرية والعملات المدعومة وآلية التسوية والمطابقة اليومية (Reconciliation).

## 2. خطوات التنفيذ البرمجي

1. **إنشاء الموصل (`ProviderAdapter`)** في `src/providers/adapters/<Provider>Adapter.ts` مع تطبيق الواجهة الموحدة في `src/providers/types.ts`.
   - ممنوع اختراع مسارات غير موثقة أو إرجاع `succeeded` من `createTransfer` مباشرة.
   - يجب أن تُنفّذ جميع استدعاءات الشبكة على الخادم فقط بعد تمرير URL عبر `assertValidExternalHttpsUrl`.
2. **تسجيل الموصل** في `src/providers/registry.ts` أو حقنه ضمن `server/externalProviderHub.ts`.
3. **إدراج المزود في لوحة الإدارة** (`الإدارة → التكاملات → مزودات المحافظ الخارجية`):
   - البدء دائماً بحالة `NOT_CONFIGURED` أو `SANDBOX` و`enabled: false`.
   - إدخال الأسرار في خزنة الأسرار المشفّرة (`POST /api/admin/external-providers/:code/credentials`). لا تُرسل أو تُعرض الأسرار الخام للواجهة أبداً.
4. **تفعيل الخدمات المدعومة فقط** من أصل الخدمات التسع:
   - `beneficiaryVerification`
   - `transferQuote`
   - `outgoingTransfer`
   - `incomingTransfer`
   - `transactionStatus`
   - `cancellation`
   - `refundReversal`
   - `webhook`
   - `reconciliation`
5. **ضبط العملات والرسوم والحدود** (`PUT /api/admin/external-providers/:code/fees-limits`).
   - تُحتسب جميع الرسوم والحدود على الخادم وتُربط بعروض تسعير مؤقتة (`90s Quote`).

## 3. بوابة الاعتماد والترقية إلى الإنتاج (Production Activation Gate)

يرفض الخادم تحويل أي مزود إلى `ACTIVE` + `enabled: true` ما لم تتحقق جميع الشروط التالية:

- [ ] اجتياز اختبارات Sandbox (`sandboxTestsPassed: true`).
- [ ] صلاحية إدارية مخوّلة (`SUPER_ADMIN`, `INTEGRATIONS_OFFICER`, أو `COMPLIANCE_OFFICER`).
- [ ] تأكيد موافقة الامتثال (`authorizedByCompliance: true`) عند الترقية إلى `production`.
- [ ] رابط HTTPS صالح ومعتمد خارج النطاقات الداخلية (SSRF Protection).
- [ ] وجود بيانات اعتماد مخزنة في الخزنة (أو موصل معتمد).
- [ ] تفعيل خدمة `outgoingTransfer: true`.

## 4. التشغيل والمراقبة المستمرة

- مراجعة أحداث Webhooks المرفوضة والمتعارضة (`review_required`).
- تشغيل المطابقة اليومية (`POST /api/admin/external-providers/:code/reconcile`) ومعالجة أي فرق (`mismatchCount > 0`).
- عند ظهور تدهور أو صيانة، تفعيل `maintenanceMode: true` لإخفاء المزود فوراً من شاشة العملاء دون حذف السجلات التاريخية.
