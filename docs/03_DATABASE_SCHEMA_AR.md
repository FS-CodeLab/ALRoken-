# 03 — هيكل قاعدة البيانات (Firestore & Blueprint Schema)

راجع ملف `firebase-blueprint.json` للاطلاع على المخطط المعتمد:
- `users/{uid}` و `users/{uid}/private/profile` (عزل بيانات PII)
- `wallets/{walletId}` بصيغة `{uid}_ILS`, `{uid}_USD`, `{uid}_JOD`, `{uid}_EGP`
- `transactions/{txId}` و `ledger_entries/{entryId}`
- `fx_rates/{pairId}` و `fx_quotes/{quoteId}`
- `biometric_devices/{credentialId}`, `digital_cards/{cardId}`, `deposits/{depositId}`, `fee_rules/{ruleId}`
