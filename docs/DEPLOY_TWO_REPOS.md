# دليل فصل ونشر مستودعي NABD CASH – نبض كاش

بسبب عدم توفر صلاحيات إنشاء مستودعات GitHub خارجية من داخل بيئة العمل هذه، يوفّر هذا الدليل المخطط الجاهز لفصل المشروع إلى مستودعين مستقلين ونشرهما على **GitHub + Vercel + Supabase**.

## 1. المستودع الأول: `nabd-cash-citizen` (واجهة المواطن والخدمات)
```bash
# أنشئ مستودعاً جديداً فارغاً على GitHub باسم nabd-cash-citizen ثم:
git clone <YOUR_SOURCE_REPO> nabd-cash-citizen
cd nabd-cash-citizen
# فعّل وضع تطبيق المواطن فقط عبر متغير البيئة:
# VITE_APP_MODE=CITIZEN_ONLY
git remote set-url origin https://github.com/<ORG>/nabd-cash-citizen.git
git push -u origin main
```

**متغيرات البيئة على Vercel (بدون أسرار موردين!):**
- `VITE_APP_MODE=CITIZEN_ONLY`
- `VITE_SUPABASE_URL=<YOUR_SUPABASE_URL>`
- `VITE_SUPABASE_ANON_KEY=<YOUR_SUPABASE_ANON_KEY>`
- `VITE_API_BASE_URL=https://api.nabdcash.com`

## 2. المستودع الثاني: `nabd-cash-admin` (لوحة الإدارة + Backend + Migrations)
```bash
git clone <YOUR_SOURCE_REPO> nabd-cash-admin
cd nabd-cash-admin
git remote set-url origin https://github.com/<ORG>/nabd-cash-admin.git
git push -u origin main
```

**تطبيق قاعدة البيانات على Supabase:**
```bash
supabase link --project-ref <YOUR_PROJECT_REF>
supabase db push
# أو نفّذ ملف الهجرة الإضافية:
# supabase/migrations/011_nabd_cash_v1_schema.sql

# نشر Edge Functions:
supabase functions deploy provider-proxy
supabase functions deploy merchant-api
```

**أسرار الخادم (Server-Side Secrets فقط — ممنوع وضعها في Frontend):**
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NABD_VAULT_ENCRYPTION_KEY` (32 بايت عشوائي لتشفير بيانات اعتماد الموردين)
- `NABD_MERCHANT_HMAC_PEPPER` (لإدارة توقيعات بوابة التجار)
- `SIGNER_DISABLED=true` (أبقِ السحب الخارجي الإنتاجي معطلاً حتى اجتياز التدقيق الأمني)

## 3. قائمة التحقق قبل التشغيل الإنتاجي
1. تأكد أن **Jawwal Pay** و **PalPay** ما زالا في حالة `INCOMPLETE / DISABLED` ومخفيين عن واجهة المواطن.
2. لا تفعّل أي خدمة رقمية قبل ربط مورد تم اختباره فعلياً عبر **اختبار اتصال المورد (`CONNECTED`)**.
3. استخدم دائماً روابط **HTTPS** لجميع الموردين وWebhooks التجار.
4. احتفظ بقيمة `SIGNER_DISABLED=true` حتى استكمال إعداد خارجي موثق للـ Signer.
