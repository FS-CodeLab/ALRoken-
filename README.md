# NABD CASH – نبض كاش (V1)

> **نبض كاش... عالمك المالي والخدمات الرقمية بين يديك.**

منظومة مالية رقمية متكاملة تجمع المحفظة متعددة العملات، كتالوج الخدمات الرقمية (اتصالات، ألعاب، بطاقات، اشتراكات، خدمات الذكاء الاصطناعي، USDT TRC20)، لوحة الإدارة الديناميكية للموردين ومنشئ API المرئي، وبوابة التجار المؤمّنة بـ **HMAC-SHA256**.

## أبرز المكونات
- **تطبيق المواطن (`src/components/nabd/NabdCitizenHub.tsx` + `src/components/CitizenApp.tsx`)**: تصميم Mobile-First بهوية نبض كاش (`#F7FAFC`, `#0EA5E9`, `#1D4ED8`, `#0F2942`, `#F97316`) مع عزل تام لبيانات الموردين والتكاليف والأسرار.
- **لوحة الإدارة (`src/components/nabd/NabdAdminSuite.tsx` + `src/components/AdminPortal.tsx`)**: إدارة الموردين الديناميكيين، منشئ طلبات API المرئي، اختبار اتصال المورد (SSRF-guarded)، إدارة الخدمات والباقات، بوابة التجار API، التوثيق العربي للتجار، الطلبات، تذاكر الدعم، وسجل التدقيق.
- **مركز أمان الخزينة المتقدم (`usdt_tron`)**: محفوظ بالكامل مع إبقاء `SIGNER_DISABLED=true` والسحب الإنتاجي معطلاً افتراضياً.
- **قاعدة البيانات والوظائف السحابية**:
  - `supabase/migrations/011_nabd_cash_v1_schema.sql` (37 جدولاً + RLS + RPC للحجز الذري).
  - `supabase/functions/provider-proxy/index.ts` (وسيط موردين آمن).
  - `supabase/functions/merchant-api/index.ts` (بوابة تجار HMAC-SHA256).
- **بوابة البوابات غير المكتملة**: تم تعطيل `Jawwal Pay` و`PalPay` ووسمهما `INCOMPLETE` وإخفاؤهما عن واجهة المواطن دون حذف البيانات التاريخية.

## التشغيل والاختبار
```bash
npm install
npm test
npm run lint
npm run build
```

## فصل المستودعات والنشر
راجع دليل النشر الكامل في [`docs/DEPLOY_TWO_REPOS.md`](./docs/DEPLOY_TWO_REPOS.md).
