# نتائج فحص حزمة HawlPay — HAWLPAY FINDINGS

> الحالة: **NOT_CONFIGURED (غير مهيأ للربط الإنتاجي)** — لا توجد وثائق API رسمية أو بيانات اعتماد Sandbox/Production بعد.

## 1. الخلاصة التنفيذية

بناءً على حزمة `Rukn Financial Integration Kit` ومخرجات الفحص الفني المتاحة، **لا يمكن اعتماد تكامل إنتاجي مباشر مع HawlPay** حالياً للأسباب التالية:

- لم يتم توفير وثائق شريك رسمية (Partner API Specification / OpenAPI).
- لم يتم توفير عنوان خادم Sandbox أو Production معتمد من الجهة المزودة.
- لم يتم توفير آلية مصادقة رسمية أو مفاتيح خادم (Client Credentials / HMAC Signing Secret / mTLS).
- لا يحتوي الأرشيف المرجعي على عقد webhook موثق أو خوارزمية تحقق من التوقيع.

## 2. البيانات الفنية الموثّقة عن التطبيق المرجعي

| البند | القيمة |
| --- | --- |
| Package Name | `com.hawlpay.app` |
| App Version | `1.0.2` |
| Framework | Expo SDK `57.0.0` (React Native) |
| JS Bundle | Hermes Bytecode (يتعذر استخلاص عقود API كاملة وموثوقة منه بدون وثائق رسمية) |
| Network Security | يتطلب مراجعة إعدادات Network Security Config قبل أي اختبار أمني متقدم |

## 3. القرار المعماري المعتمد داخل RUKN WALLET

1. **إلغاء أي ربط حساب خارجي / OAuth / كلمات مرور / OTP** بين العميل وHawlPay.
2. اعتماد نموذج **التحويل عبر مزود مالي (Provider-Based External Wallet Transfer)** مُدار مركزياً من الخادم.
3. إبقاء `HAWLPAY` في حالة **`NOT_CONFIGURED`** داخل لوحة الإدارة (`الإدارة → التكاملات → مزودات المحافظ الخارجية`) وإخفائه بالكامل عن العملاء.
4. تنفيذ `HawlPayAdapter` بنهج **Fail-Closed**: جميع العمليات الحية تطلق `HawlPayNotConfiguredError` (`HAWLPAY_NOT_CONFIGURED`)، و`verifyWebhook` يرجع `false`، و`healthCheck` يرجع `ok: false`.
5. عزل `MockSandboxHawlPayAdapter` (`isMockSandbox: true`) للاختبارات الداخلية فقط مع وسم `isSandboxSimulation: true` دون أي تسوية مالية حقيقية أو ظهور للعملاء.

## 4. المتطلبات اللازمة لبدء التفعيل الرسمي

- اتفاقية شريك/تكامل رسمية وصلاحيات تحويل مالي (Compliance Authorization).
- وثائق API رسمية شاملة لـ: التحقق من المستفيد، التسعير، تنفيذ التحويل، الاستعلام، الإلغاء، الاسترجاع، Webhooks، والمطابقة اليومية.
- بيئة Sandbox مستقلة مع بيانات اختبار رسمية.
- أسرار مصادقة مخزنة في الخزنة الخلفية فقط (Secret Manager / AES-256-GCM Vault).
- قائمة عناوين IP المعتمدة (IP Allowlist) وقواعد Retry / Idempotency الرسمية.
