# 15 — المصادقة البيومترية WebAuthn FIDO2 والأمان السيبراني

- تسجيل وتوثيق الأجهزة عبر `server/biometricAuth.ts` باستخدام تشفير ECDSA P-256 SPKI (`node:crypto`).
- مسارات API: `/api/biometric/register/challenge`, `/api/biometric/register/verify`, `/api/biometric/auth/challenge`, `/api/biometric/auth/verify`, `/api/biometric/devices`.
- حماية من CSRF/SSRFs/Injection وعزل بيانات PII عن العام.
