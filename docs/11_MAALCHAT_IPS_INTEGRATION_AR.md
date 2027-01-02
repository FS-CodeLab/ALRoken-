# 11 — تكامل Maalchat IPS v1.1

- منفذ عبر `src/modules/maalchat-ips/` و `src/modules/ips/`.
- يستخدم RSA encryption عند ضبط المفتاح العام الرسمي، ويلتزم بحالة `MISSING_CREDENTIALS` عند غياب `API_KEY` أو مسارات الإنتاج.
