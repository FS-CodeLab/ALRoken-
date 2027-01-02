# 09 — دليل المزودين وخزنة الأسرار المشفرة AES-256-GCM

- قائمة المزودين العامة: `GET /api/v1/providers` (تدعم التصفية حسب الدولة `PS` / `EG` / `INTL` والعملة).
- خزنة الأسرار ذات 15 حقلاً (`BASE_URL`, `API_KEY`, `ACCESS_TOKEN`, `SECRET_KEY`, `CLIENT_ID`, `CLIENT_SECRET`, `CHANNEL_SOURCE`, `DEVICE_UDID`, `MERCHANT_ID`, `WEBHOOK_SECRET`, `HMAC_SECRET`, `CERTIFICATE`, `PUBLIC_KEY`, `PRIVATE_KEY`).
- مسارات الإدارة: `GET /api/admin/providers`, `POST /api/admin/providers`, `PUT /api/admin/providers/:id/secrets`.
