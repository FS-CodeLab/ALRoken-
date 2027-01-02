# 14 — رسائل SMS والتحقق OTP (فلسطين ومصر)

- تطبيع وتحقق E.164 لأرقام فلسطين (`+970` / `+972`) ومصر (`+20`) عبر `src/lib/onboardingValidation.ts` و `POST /api/v1/accounts/validate-phone`.
- إرسال عبر مزود TweetSMS الرسمي المربوط بـ `/api/admin/sms/*` ومركز قوالب الرسائل.
