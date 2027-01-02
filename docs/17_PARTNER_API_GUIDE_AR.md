# 17 — دليل ربط الشركاء (RUKN Partner API)

- المصادقة عبر `POST /api/v1/oauth/token` باستخدام `client_id` و `client_secret`.
- استعلام الرصيد عبر `GET /api/v1/partner/balance` بجميع العملات (`ILS, USD, JOD, EGP`).
- تنفيذ التحويلات عبر `POST /api/v1/transfers` مع إلزامية `Idempotency-Key`، وتوقيع إشعارات Webhook بـ `HMAC-SHA256`.
