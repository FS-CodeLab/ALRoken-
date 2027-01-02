# 04 — دفتر الأستاذ المزدوج القيد (Double-Entry Ledger)

تُنفذ كافة الحركات المالية عبر `src/lib/ledgerEngine.ts` داخل معاملات Firestore الذرية (`runTransaction`):
- كل حركة تُسجل بقيدين متوازنين (`DEBIT` و `CREDIT`) بنفس العملة وبوحدات صغرى صحيحة.
- يتحقق `verifyLedgerDoubleEntryBalance()` من تساوي مجموع المدين والدائن لكل عملة من العملات الأربع (`ILS`, `USD`, `JOD`, `EGP`).
