# 07 — الدفع عبر QR بالكاميرا وشبكة التجار

- توليد مصفوفة QR مطابقة لمعيار ISO-18004 عبر مكتبة `qrcode` في `src/components/QrMatrix.tsx`.
- مسح حي بالكاميرا الخلفية/الأمامية أو من صورة عبر `jsQR` في `src/components/QrCameraScannerModal.tsx`.
- محلل الحمولات `parseScannedQrPayload()` يدعم: `RUKN:<acc>:<wlt>`، `RUKN:MERCHANT:...`, `RUKN:PAY:...`, `RUKN:IPS:...`, JSON.
