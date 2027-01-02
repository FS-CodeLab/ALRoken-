# دليل دمج وتشغيل وحدة Maalchat IPS Integration v1.1 في RUKN WALLET

## 1. نظرة عامة على البنية المعمارية
تم دمج وحدة **`RUKN Maalchat IPS Integration (v1.1)`** كوحدة Backend مستقلة ومنظمة داخل:
- `src/modules/maalchat-ips/crypto.ts`: التشفير المحلي المعتمد (`AES-256-GCM` مع IV بطول 12 بايت ووسم مصادقة 128-bit، وتغليف مفتاح AES عبر `RSA/ECB/PKCS1Padding` باستخدام `MAALCHAT_RSA_PUBLIC_KEY`) وبناء وتحقق كائنات DTOs.
- `src/modules/maalchat-ips/client.ts`: عميل HTTP الموثق بجميع المسارات العشرة، والترويسات الرسمية (`Authorization-Token`, `User-Agent`, `Accept-Language`), وفحص SSRF/HTTPS، ومعالجة `HTTP 401` و`HTTP 403` و`Timeout` والاستجابات غير المتوقعة (HTML / غير JSON).
- `src/modules/maalchat-ips/service.ts`: طبقة الخدمة المحمية بالخزينة المشفرة (`maalchat_ips_v11`)، سجل الفحوصات والأخطاء المنقّى، تقييم الصلاحيات، ومنع إعادة الإرسال التلقائي بعد `Timeout` على مسارات `v2`.
- `src/modules/maalchat-ips/router.ts`: موجه Express مثبت على المسار `/api/maalchat-ips` مع حماية Firebase Auth + RBAC + TOTP للعمليات الحساسة.
- `src/components/admin/MaalchatIpsAdminPanel.tsx`: لوحة التحكم الإدارية العربية بعنوان **«تكامل Maalchat IPS»** داخل بوابة الإدارة (`AdminPortal.tsx`).

---

## 2. المسارات الموثقة فقط (بدون أي تخمين)
| Method | Endpoint | الوظيفة |
|---|---|---|
| `GET` | `ips/get-ips-banks` | جلب قائمة البنوك المعتمدة وفحص القراءة فقط |
| `GET` | `ips/get-send-money-data` | جلب بيانات شاشة الإرسال (البنوك والمستفيدون والأسباب) |
| `GET` | `ips/get-ips-sendmoney-reasons` | جلب قائمة أسباب التحويل المعتمدة |
| `POST` | `ips/inquire-external-account` | الاستعلام عن حساب بنكي أو محفظة خارجية (`InquireIPSAccountRequest`) |
| `POST` | `ips/inquire-ips-alias-account` | الاستعلام عبر الاسم المستعار (`Alias`) |
| `POST` | `ips/v2/prepare-send-money` | تجهيز طلب التحويل (مشفر بـ RSA + AES-256-GCM) |
| `POST` | `ips/v2/send-money` | تنفيذ التحويل الفعلي (مشفر بـ RSA + AES-256-GCM + OTP) |
| `GET` | `ips/get-ips-requests-list` | جلب قائمة طلبات التحويل الفوري مع معامل الترقيم (`page`) |
| `GET` | `ips/get-ips-request/{id}` | جلب تفاصيل حالة طلب تحويل محدد |
| `GET` | `user/ips/get-user-ips-account` | جلب بيانات حساب IPS للمستخدم |

---

## 3. متطلبات الأمان ومعالجة الأخطاء
1. **عدم تسريب الأسرار**: `MAALCHAT_AUTH_TOKEN`, `MAALCHAT_RSA_PUBLIC_KEY`, OTP، وبيانات الحمولات المشفرة تُحفظ وتُعالج على الخادم فقط ولا تُرسل أبداً إلى واجهة المتصفح ولا تُسجل في Logs أو قواعد البيانات.
2. **معالجة `HTTP 401`**: تشير إلى انتهاء أو رفض `Authorization-Token`. لا يوجد مسار `refresh-token` في عميل Maalchat المفحوص، لذا يلزم تجديد التوكن عبر مسار تسجيل الدخول المعتمد من المزود.
3. **معالجة `HTTP 403`**: تعني رفض الصلاحية للحساب أو التكامل على المسار المستهدف.
4. **سياسة مهلة الاتصال (`Timeout` — 30 ثانية افتراضياً)**: يُحظر تماماً إعادة إرسال `ips/v2/prepare-send-money` أو `ips/v2/send-money` تلقائياً لنفس `log_id` بعد انتهاء المهلة؛ يجب الاستعلام أولاً عبر `ips/get-ips-requests-list` أو `ips/get-ips-request/{id}` لمنع الازدواج المالي.
5. **عدم استخدام `ws://chat.maalchat.ps/ws`**: هذا المسار خاص بدردشة WebSocket غير المشفرة ولا يُستخدم مطلقاً في أي مسار مالي.

---

## 4. تقرير الاختبارات المرتبة (6 مراحل)
تم تنفيذ حزمة الاختبار الشاملة في `src/modules/maalchat-ips/tests/maalchat-ips.test.ts` وفق التسلسل المعتمد:
1. **تهيئة الوحدة وفحص الإعدادات الناقصة**: التحقق من رفض الطلبات عند غياب `MAALCHAT_AUTH_TOKEN` أو `MAALCHAT_SANDBOX_BASE_URL` دون إرسال أي طلب شبكي.
2. **التشفير المحلي (`AES-256-GCM` + `RSA/ECB/PKCS1Padding`)**: توليد زوج مفاتيح RSA 2048-bit محلي وفك تشفير الحزمة للتحقق الكامل من تطابق IV (12 بايت)، ووسم المصادقة GCM (16 بايت)، ومفتاح AES (32 بايت)، والنص الصريح UTF-8.
3. **التحقق من DTOs**: التحقق من `validateInquiryDto` و`buildPrepareTransferDto` و`buildExecuteTransferDto` ورفض القيم الناقصة أو غياب رمز OTP.
4. **اختبار معالجة الأخطاء**: محاكاة `401`, `403`, استجابات HTML غير JSON، و`Timeout` (`AbortError`) والتحقق من قفل إعادة الإرسال لنفس `log_id`.
5. **فحص الاتصال للقراءة فقط على Sandbox الوهمي**: التأكد من نجاح `GET ips/get-ips-banks` مع بقاء `canExecuteLiveTransfer = false` لأن نجاح القراءة لا يثبت صلاحية التنفيذ.
6. **اختبار تدفق Sandbox (Inquiry + Prepare Encrypted)**: تنفيذ استعلام وتجهيز مشفر على Sandbox وهمي فقط دون إجراء أي تحويل مالي حقيقي، والتأكد من حجب التنفيذ على الإنتاج دون تفويض رسمي.

---

## 5. النواقص المطلوبة من مزود Maalchat قبل الانتقال للتجارب الحية
| العنصر الناقص | الحالة الحالية | المطلوب من المزود |
|---|---|---|
| `MAALCHAT_SANDBOX_BASE_URL` | **غير متوفر** في الأرشيف المصدري | رابط بيئة Sandbox الرسمي المعتمد عبر HTTPS |
| `MAALCHAT_AUTH_TOKEN` | **غير مهيأ** | رمز `Authorization-Token` رسمي مصرح به للتكامل |
| `MAALCHAT_RSA_PUBLIC_KEY` | **غير مهيأ** | مفتاح RSA العام الرسمي لبيئة Sandbox وبيئة Production |
| حسابات الاختبار وآلية OTP | **غير متوفرة** | حسابات اختبار مرخصة وآلية التحقق من OTP |
| اسم معامل ترقيم الصفحات | مفعل افتراضياً كـ `page` | تأكيد اسم المعامل الحقيقي (`DataLayout.ELEMENT`) من التوثيق الرسمي |
| استجابة `GET ips/get-ips-banks` الحية | بانتظار التوكن الرسمي | التحقق الفعلي من مصفوفة البنوك والحقول العائدة |

---

## 6. تعليمات تشغيل المشروع والاختبارات محلياً
```bash
# 1. تثبيت الاعتماديات
npm install

# 2. نسخ ملف البيئة وتعبئة متغيرات MAALCHAT_* على الخادم فقط
cp .env.example .env

# 3. تشغيل الاختبارات الشاملة (تشمل اختبارات Maalchat IPS الـ 6)
npm test

# 4. فحص الأنواع وبناء الواجهة
npm run lint
npm run build

# 5. تشغيل الخادم المتكامل (الواجهة + /api/maalchat-ips)
npm run dev
```
