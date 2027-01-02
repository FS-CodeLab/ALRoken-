# RUKN IPS ENGINE — Security & Financial Controls

## 1. Production-Only Execution Policy
- Sandbox/Staging execution is explicitly prohibited (`IPS_SANDBOX_FORBIDDEN`, HTTP 400).
- `validateIpsProductionUrl` enforces `https://` protocol, blocks hostnames containing `sandbox|staging|mock|fake|demo`, and applies an SSRF guard rejecting `localhost`, `.local`, `.internal`, IPv4 loopback/private ranges (`10.x`, `127.x`, `169.254.x`, `172.16-31.x`, `192.168.x`, `100.64-127.x`), and IPv6 ULA/link-local addresses.

## 2. Server-Side Secrets & Vault Encryption
- All IPS credentials (`apiKey`, `authToken`, `clientId`, `clientSecret`, `signingSecret`, `webhookSecret`) are encrypted using **AES-256-GCM** inside `server/securityEngine.ts` (`/tmp/rukn_secret_vault_v1.enc`) under `WALLET_RAIL`.
- Secrets are never stored in Firestore or exposed to frontend clients (admin endpoints return masked `••••XXXX` indicators only).

## 3. Authentication, Outbound Signing & Webhook Anti-Replay
- **Citizen Routes** (`/api/ips/status`, `/participants`, `/beneficiary/verify`, `/transfers/prepare`, `/transfers/execute`, `/transfers/inquire`): Require verified Firebase ID Token + browser CSRF origin protection + dedicated IPS rate limiting (`ips_verify` 25/min, `ips_exec` 12/min).
- **Beneficiary Verification Binding**: `verifyIpsBeneficiary` issues a 10-minute HMAC-SHA256 signed `verificationToken` bound to `uid`, `providerId`, `beneficiaryType`, `participantCode`, normalized identifier, and currency. `executeIpsTransfer` verifies this token before dispatch.
- **Outbound HMAC**: When `signingSecret` is configured, requests carry `X-Timestamp` and `X-Signature = HMAC_SHA256(signingSecret, "{ts}.{METHOD}.{path}.{bodyJson}")`.
- **Inbound Webhook Verification** (`POST /api/ips/webhooks/:providerId`):
  1. Verifies HMAC-SHA256 signature (`X-IPS-Signature` / `X-Signature`) with constant-time comparison (`crypto.timingSafeEqual`).
  2. Rejects missing or expired timestamps beyond ±300 seconds (`X-IPS-Timestamp`).
  3. Blocks duplicate `eventId` deliveries (`IPS_WEBHOOK_REPLAY`, HTTP 409).
  4. Blocks updates whose `amountMinor` or `currency` does not match the internal record (`IPS_WEBHOOK_AMOUNT_MISMATCH`, HTTP 409).

## 4. Atomic Ledger & No Blind Auto-Retry
1. **Reserve**: Citizen wallet moves `totalDebitMinor` from `personalAvailableMinor` to `personalReservedMinor`, writing `RESERVED` ledger transaction & `PROCESSING` IPS record.
2. **Dispatch**: Server executes transfer with `Idempotency-Key` + SHA-256 request fingerprint (`IPS_IDEMPOTENCY_CONFLICT` 409 on payload mismatch).
3. **Outcome**:
   - `SUCCESS` -> Debits `personalReservedMinor`, marks transaction `POSTED`, posts balanced `DEBIT`/`CREDIT` `ledger_entries`.
   - `FAILED` -> Releases `personalReservedMinor` back to `personalAvailableMinor`, marks transaction `CANCELLED`.
   - `PENDING` / `PROCESSING` / `UNKNOWN` -> Keeps `personalReservedMinor` safely escrowed; re-submission is blocked (`IPS_RETRY_BLOCKED_UNKNOWN_STATE` 409) until resolved by Inquiry or Webhook.

## 5. RBAC Matrix & Sensitive Operation MFA
- **SUPER_ADMIN**: Full dashboard, credentials, connection probe, execute, inquiry, refund, reconciliation (TOTP MFA checked when enrolled for credential edits & refunds).
- **FINANCE_MANAGER / OPERATIONS_MANAGER**: Connection probe, execute, inquiry, refund, reconciliation (no raw credential management).
- **INTEGRATIONS_OFFICER**: Credential management, connection probe, inquiry (no execute/refund).
- **AUDITOR / COMPLIANCE_OFFICER / RISK_MANAGER**: View dashboard, inquiry, reconciliation (read-only audit).
- **CUSTOMER_SUPPORT**: View dashboard & inquiry only — explicitly forbidden from executing transfers, modifying credentials, adjusting ledgers, or issuing refunds (`IPS_RBAC_FORBIDDEN`, HTTP 403).

## 6. Secret & PII Redaction
`redactIpsPayload` scrubs all keys matching `pin`, `otp`, `password`, `secret`, `apiKey`, `token`, `authorization`, `hmac`, `privateKey`, and `signature` prior to storing logs in memory, disk, or Firestore.
