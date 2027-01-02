# دليل تكامل USDT (TRC20) داخل محفظة الركن (ALRUKN WALLET)

## 1. ملخص التدقيق المعماري (Phase 1 Audit)

- **الواجهة الحالية**: React 19 + Vite 8 + TypeScript + Tailwind CSS v4 (مع `qrcode` و `jsqr` للمسح الضوئي بالكاميرا).
- **الخادم الحالي**: Express 4 عبر `server.ts` على المنفذ `3000`، مع موجهات منفصلة في `/server/`.
- **قاعدة البيانات النشطة فعلياً في المشروع**: Firebase Firestore (`ai-studio-d159eb79-4082-4279-83ad-bc2341ec36e5`) مع مصادقة Google الموثقة (`email_verified == true`).
- **قاعدة بيانات Supabase PostgreSQL**: غير متصلة كخادم حي داخل هذا المستودع، لكن تم تجهيز ملف الهجرة الكامل الإنتاجي لها:
  - `/supabase/migrations/002_usdt_trc20_custodial.sql`
  - يشمل الجداول الـ 11 كاملةً (`usdt_accounts`, `deposit_addresses`, `crypto_transactions`, `crypto_withdrawals`, `crypto_deposits`, `ledger_accounts`, `ledger_entries`, `crypto_network_settings`, `crypto_provider_events`, `crypto_audit_logs`, `admin_settings`)، بدقة `NUMERIC(30,6)`، ومنع الأرصدة السالبة، وقيود عدم التعديل على `ledger_entries`، ودوال RPC ذرية، وسياسات RLS صارمة.
  - لم يتم تنفيذ أي SQL تلقائياً على قاعدة إنتاجية.

## 2. الملفات الجديدة والمعدلة

### ملفات جديدة
- `/supabase/migrations/002_usdt_trc20_custodial.sql` — مخطط Supabase PostgreSQL الإنتاجي الكامل.
- `/src/lib/usdtUtils.ts` — دوال حسابات `BigInt` micro-USDT الدقيقة (6 خانات عشرية، بدون Floating Point) وروابط Tronscan.
- `/server/usdtTypes.ts` — عقود البيانات وأنواع السجلات المالية.
- `/server/tronCrypto.ts` — تحقق Base58Check حقيقي، اشتقاق HD (`BIP-32/BIP-44` عبر `TRON_HD_XPUB` أو `TRON_HD_MNEMONIC`)، ترميز ABI، وتوقيع `secp256k1` (`[r, s, v+27]`).
- `/server/tronGridClient.ts` — عميل TronGrid REST API الحي مع إعادة المحاولة والتراجع الأسي وفحص SSRF.
- `/server/usdtCustodialEngine.ts` — المحرك المالي الخادمي (تشفير AES-256-GCM، قفل تزامن Mutex، دفتر قيد مزدوج، مراقبة الإيداعات، دورة السحب بـ 9 حالات، التحويل الداخلي المجاني).
- `/server/usdtRouter.ts` — مسارات `/api/usdt/*` للمواطن و `/api/admin/usdt/*` للإدارة.
- `/src/components/UsdtWalletPanel.tsx` — واجهة USDT داخل محفظة المواطن (استقبال / سحب خارجي / تحويل داخلي / سجل).
- `/src/components/admin/UsdtTronAdminPanel.tsx` — لوحة إدارة USDT وTRON داخل بوابة الإدارة.
- `/tests/usdt_trc20_custodial.test.ts` — اختبارات شاملة للتشفير والمحاسبة والأمان ودورة المعاملات.

### ملفات معدّلة (تعديلات جراحية دون حذف أي ميزة)
- `/.env.example` — إضافة أسماء المتغيرات البيئية الخاصة بـ TRON بقيم فارغة للأسرار.
- `/server.ts` — تركيب `createUsdtRouter` وتشغيل المراقب الخلفي للإيداعات والسحوبات.
- `/src/components/CitizenApp.tsx` — إضافة تبويب **`محفظة USDT (TRC20)`** وزر سريع `USDT` دون حذف أي عملة (`ILS`, `USD`, `JOD`, `EGP`).
- `/src/components/AdminPortal.tsx` — إضافة قسم **`إدارة USDT وTRON`** في القائمة الجانبية.

## 3. متغيرات البيئة (الخادم فقط)

```env
TRON_NETWORK=TRON_NILE
TRONGRID_API_KEY=
TRONGRID_BASE_URL=
TRON_USDT_CONTRACT_ADDRESS=
TRON_HD_XPUB=
TRON_HD_MNEMONIC=
TRON_HOT_WALLET_ADDRESS=
TRON_HOT_WALLET_PRIVATE_KEY=
USDT_CUSTODY_MODE=WATCH_ONLY
USDT_ENCRYPTION_KEY=
```

> **توصية أمنية إلزامية للإنتاج**: استخدم `TRON_HD_XPUB` (مراقبة واشتقاق فقط على مسار `m/44'/195'/0'/0`) بدلاً من وضع `TRON_HD_MNEMONIC` على الخادم، واستخدم مزود حفظ **HSM أو MPC** لتوقيع السحوبات بدلاً من المفاتيح الساخنة المحلية.

## 4. التشغيل والاختبار

```bash
npm test
npm run lint
npm run build
```

## 5. قائمة الجاهزية قبل تفعيل TRON Mainnet

1. اجتياز اختبارات الإيداع والسحب والتحويل الداخلي الكاملة على **TRON Nile Testnet** أولاً.
2. مراجعة وتنفيذ `/supabase/migrations/002_usdt_trc20_custodial.sql` بعد موافقة صريحة (عند ربط Supabase الإنتاجي).
3. ضبط `TRONGRID_API_KEY` الرسمي وتأكيد اختبار الاتصال الحي عبر زر **«اختبار اتصال TronGrid»**.
4. تفعيل `TRON_MAINNET` بالعقد الرسمي **`TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t`** فقط بعد المراجعة الأمنية والقانونية والامتثال (KYC/AML) وتأكيد رصيد `TRX` للطاقة والرسوم في المحفظة الساخنة.
5. إبقاء وضع السحب على **«موافقة الإدارة» (`MANUAL_APPROVAL`)** عند الإطلاق الأول مع اختبار زر **الإيقاف الطارئ**.
