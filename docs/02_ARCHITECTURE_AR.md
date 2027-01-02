# 02 — المعمارية الهندسية للمنصة (System Architecture)

## الطبقات الأساسية
1. **واجهة الويب والتطبيق الهجين**: React 19 + TypeScript + Tailwind CSS + Capacitor Android.
2. **الطبقة الخادمة (Node.js / Express)**: `server.ts` يدمج `enterpriseRouter`, `ipsRouter`, `ruknPartnerApi`, `fxEngine`, `providersDirectory`, `biometricAuth`, `digitalCardsDeposits`.
3. **قاعدة البيانات والمصادقة**: Firebase Auth + Firestore مع قواعد أمان صارمة في `firestore.rules`.
4. **خزنة الأسرار المشفرة**: تشفير AES-256-GCM في `server/securityEngine.ts` دون إرجاع أي أسرار للواجهة.
