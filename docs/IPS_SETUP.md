# RUKN IPS ENGINE — Setup & Architecture Guide

## 1. Overview
`RUKN IPS ENGINE – INSTANT PAYMENT SYSTEM` is an isolated, Production-only Instant Payment System module embedded inside **AL RUKN WALLET (`RUKN WALLET 2026`)**. It enables instant outbound transfers to Palestinian banks and licensed digital wallets (P2P / P2B / Account-to-Account) using strict double-entry accounting, server-side secret vault storage, idempotency protection, and zero-hallucination endpoint validation.

## 2. Module Layout
```
src/modules/ips/
  adapters/maalchat.adapter.ts      # Abstract IpsProviderAdapter + Maalchat & PalPay iBuraq production adapters
  controllers/ips.controller.ts     # Express HTTP handlers (Auth, RBAC, MFA, Production-only gate)
  middleware/ips.security.ts        # RBAC capability matrix, IPS rate limiter, HMAC webhook anti-replay
  routes/ips.routes.ts              # Router mounted at /api/ips
  services/
    ips.auth.ts                     # Vault secrets, capability evaluation, readiness & redacted log store
    ips.provider.ts                 # Provider overview, config updates, live connection/auth probe
    ips.beneficiary.ts              # Participants directory, beneficiary check & HMAC verificationToken
    ips.transfer.ts                 # Pre-transfer validation, idempotency, atomic execution & UNKNOWN hold
    ips.inquiry.ts                  # Live transaction inquiry & signed Webhook processing
    ips.refund.ts                   # RBAC-restricted refund/reversal execution with anti-duplicate guard
    ips.reconciliation.ts           # Double-entry ledger + provider state/amount reconciliation
  validators/ips.validators.ts      # HTTPS/SSRF guard, Mobile/IBAN/Alias checks, limits & injection guard
  utils/
    ips.errors.ts                   # IpsEngineError, canonical status normalization, secret/PII redactor
    ips.idempotency.ts              # SHA-256 request fingerprint & state-aware replay/block guard
  tests/
    ips.auth.test.ts
    ips.beneficiary.test.ts
    ips.transfer.test.ts
    ips.inquiry.test.ts
```

## 3. Database & Persistence
1. **Relational SQL Schema (PostgreSQL)**:
   - Migration: `database/migrations/001_rukn_ips_engine.sql` (15 tables using `BIGINT` minor units and strict `CHECK` constraints).
   - Seed: `database/seeds/001_ips_default_providers.sql` (initial providers, chart of accounts, and `ips_engine_policy`).
2. **Cloud Firestore & Security Rules**:
   - Blueprint: `firebase-blueprint.json` (`IPS_INSTANT_TRANSFER`, `IPS_REFUND`, plus 9 collections: `ips_providers`, `ips_beneficiaries`, `ips_transfers`, `ips_attempts`, `ips_refunds`, `ips_webhooks`, `ips_reconciliation`, `ips_api_logs`, `ips_connection_attempts`).
   - Deployed Rules: `firestore.rules` enforces atomic reservation -> `POSTED`/`CANCELLED` settlement coupling between `wallets`, `ledger_transactions`, `ledger_entries`, and `ips_transfers`.

## 4. Environment Variables (`.env`)
All credentials stay strictly on the server via `.env` or the AES-256-GCM Secret Vault (`/tmp/rukn_secret_vault_v1.enc`). Never expose `MAALCHAT_IPS_*` or `PALPAY_IBURAQ_*` keys with a `VITE_` prefix.
- `MAALCHAT_IPS_BASE_URL` (default unverified reference: `https://apiproduction.maalchat.ps/rest`)
- `MAALCHAT_IPS_AUTH_SCHEME` (`API_KEY_HEADER` | `BEARER` | `CLIENT_CREDENTIALS` | `HMAC_SHA256`)
- `MAALCHAT_IPS_API_KEY`, `MAALCHAT_IPS_AUTH_TOKEN`, `MAALCHAT_IPS_CLIENT_ID`, `MAALCHAT_IPS_CLIENT_SECRET`, `MAALCHAT_IPS_SIGNING_SECRET`, `MAALCHAT_IPS_WEBHOOK_SECRET`
- `MAALCHAT_IPS_HEALTH_PATH`, `MAALCHAT_IPS_PARTICIPANTS_PATH`, `MAALCHAT_IPS_VERIFY_PATH`, `MAALCHAT_IPS_PRE_TRANSFER_PATH`, `MAALCHAT_IPS_EXECUTE_PATH`, `MAALCHAT_IPS_INQUIRE_PATH`, `MAALCHAT_IPS_REFUND_PATH`
- `PALPAY_IBURAQ_BASE_URL` (`https://mahfazatim2.palpay.ps/api/v1.0`), `PALPAY_IBURAQ_API_KEY`, `PALPAY_IBURAQ_AUTH_TOKEN`, `PALPAY_IBURAQ_WEBHOOK_SECRET`
