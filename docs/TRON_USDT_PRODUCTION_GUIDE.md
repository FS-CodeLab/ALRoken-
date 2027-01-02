# ALRUKN WALLET — دليل تشغيل وإطلاق تكامل TRON & USDT (Nile & Mainnet)

## 1. الواقع المعماري الحالي
- قاعدة البيانات الفعّالة حالياً في التطبيق هي **Firebase Firestore**، مع الحفاظ الكامل على جميع الوظائف والمحافظ الحالية دون حذف أو تعطيل.
- تم تجهيز جميع ملفات الترحيل الخاصة بـ **Supabase PostgreSQL** (`supabase/migrations/002..005*.sql`) و**Edge Function** (`supabase/functions/tron-webhook/index.ts`) لتطبيقها عند ربط مشروع Supabase الإنتاجي.

## 2. عناوين وإعدادات الشبكات المعتمدة
| الشبكة | RPC | Explorer | عقد USDT |
| :--- | :--- | :--- | :--- |
| Nile Testnet | `https://nile.trongrid.io` | `https://nile.tronscan.org` | يُضبط عبر `TRON_USDT_NILE_CONTRACT` (ممنوع استخدام عقد Mainnet على Nile) |
| TRON Mainnet | `https://api.trongrid.io` | `https://tronscan.org` | `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` (6 خانات عشرية) |

- **عنوان خزينة الشركة (عام فقط):** `TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV`
- العنوان العام وحده لا يثبت الملكية؛ استخدم نقطة `/api/tron/ownership-challenge` لتوليد رسالة تحقق غير مالية وتوقيعها خارجياً.

## 3. نقاط Backend المضافة
- `GET /api/tron/health?network=nile|mainnet`
- `GET /api/tron/treasury/config`
- `GET /api/tron/account?network=...&address=...`
- `GET /api/tron/balances?network=...&address=...`
- `GET /api/tron/usdt-transfers?network=...&address=...`
- `GET /api/tron/estimate-fees?network=...&from=...`
- `POST /api/tron/verify-deposit`
- `POST /api/tron/ownership-challenge`
- `GET /api/tron/transaction/:txid`
- `POST /api/tron/webhook` (HMAC + تحقق مستقل إلزامي من TronGrid)

## 4. شروط الأمان وإدارة الأسرار
- ممنوع وضع `SUPABASE_SERVICE_ROLE_KEY` أو المفاتيح الخاصة في Frontend أو GitHub.
- حالة خدمة التوقيع تبقى **`SIGNER_DISABLED`** تلقائياً إلى حين ضبط `TRON_SIGNER_PROVIDER` و`TRON_SIGNER_ENDPOINT` و`TRON_SIGNER_SECRET` على الخادم فقط.
- الإيداعات المؤسسية يمكن لمنشئها المعتمد مراجعتها واعتمادها، بينما تخضع أوامر الصرف والسحب الخارجي لسياسة الرقابة المزدوجة (Maker-Checker).
- جميع المبالغ تُحسب بأعداد صحيحة دقيقة (`BigInt` / `NUMERIC(30,6)`) دون floating-point.
