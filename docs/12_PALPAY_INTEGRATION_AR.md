# 12 — تكامل بوابة PalPay Wallet

- منفذ عبر `server/palpayEngine.ts` ومسارات `/api/palpay/verify-beneficiary`, `/api/palpay/pre-transfer`, `/api/palpay/confirm-transfer`, `/api/palpay/check-status`.
- يدعم عمليتي `PAY_TO_FRIEND` و `DIRECT_TRANSFER` وفق سياسات المصادقة المحمية على الخادم.
