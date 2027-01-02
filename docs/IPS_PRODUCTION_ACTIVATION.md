# RUKN IPS ENGINE — Official Production Activation Checklist

Because `RUKN IPS ENGINE` operates strictly on **Production** with zero fake/mock endpoints, a provider remains blocked (`MISSING_CREDENTIALS` or `ENDPOINT_DOCS_REQUIRED`) until every step below is completed:

## Step 1: Obtain Official Production Agreements & Docs
- Obtain official IPS API technical specification from **Maalchat** (`apiproduction.maalchat.ps`) and/or **PalPay / PMA iBuraq** (`mahfazatim2.palpay.ps`).
- Confirm the exact **Production Base URL**, **Auth Scheme** (`API_KEY_HEADER`, `BEARER`, `CLIENT_CREDENTIALS`, or `HMAC_SHA256`), and exact **relative paths** for:
  1. Health / Status check (`healthPath`)
  2. Participants Directory (`participantsPath`)
  3. Beneficiary Verification (`verifyBeneficiaryPath`)
  4. Optional Pre-Transfer / Quote (`preTransferPath`)
  5. Execute Instant Transfer (`executeTransferPath`)
  6. Transaction Status Inquiry (`inquireTransactionPath`)
  7. Refund / Recall (`refundTransferPath`, only if contractually supported)

## Step 2: Configure Secrets & Endpoints on the Server
Either set environment variables in server `.env` (restart server) **OR** enter them as `SUPER_ADMIN` / `INTEGRATIONS_OFFICER` in **لوحة الإدارة -> محرك التحويل الفوري IPS**:
1. Enter the verified HTTPS Production Base URL and check **"الرابط موثق رسمياً"**.
2. Select the official Auth Scheme and enter the Production credentials (`apiKey`, `authToken`, `clientId`, `clientSecret`, `signingSecret`, `webhookSecret`).
3. Fill in all required official `endpointMap` paths.
4. Enable the gateway toggle and enter your 6-digit Admin TOTP code if MFA is enrolled, then click **"حفظ الإعدادات في الخزينة المشفرة"**.

## Step 3: Execute Live Production Connection & Auth Probe
1. Click **"اختبار الاتصال والمصادقة الإنتاجية"** (`POST /api/ips/admin/providers/:providerId/test`).
2. Verify HTTP 2xx response (`ok: true`) and confirm `readinessStatus` transitions to **`ACTIVE`** across both the Admin Console and Citizen IPS tab.
3. Verify `GET /api/ips/participants?providerId=...` returns the live bank/wallet participant list.

## Step 4: Verify Webhook & Reconciliation Before Public Rollout
1. Register `https://<your-production-domain>/api/ips/webhooks/<providerId>` with the IPS provider using the configured `webhookSecret`.
2. Perform one controlled low-value Production verification transfer to an owned account, verify status inquiry (`POST /api/ips/transfers/inquire`), confirm double-entry `ledger_entries` balance (`MATCHED` in Reconciliation tab), and verify receipt in the destination bank/wallet.
