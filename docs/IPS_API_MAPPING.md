# RUKN IPS ENGINE — Provider Adapter & API Mapping

## 1. Abstract Contract (`IpsProviderAdapter`)
Defined in `src/modules/ips/adapters/maalchat.adapter.ts`:
- `testConnectionAndAuth(meta, secrets)`
- `fetchParticipants(meta, secrets)`
- `verifyBeneficiary(meta, secrets, input)`
- `prepareOrQuoteTransfer(meta, secrets, input)`
- `executeTransfer(meta, secrets, input)`
- `inquireTransaction(meta, secrets, input)`
- `refundTransaction(meta, secrets, input)`

Adding another Palestinian IPS rail requires implementing `IpsProviderAdapter` and registering its `providerId` without modifying UI or ledger logic.

## 2. Verified vs. Unverified Endpoints (Strict Anti-Hallucination Audit)

### A. `maalchat_ips` — Maalchat IPS Gateway
- **Base URL in repository config**: `https://apiproduction.maalchat.ps/rest`
- **Status (`baseUrlVerified`)**: `false` — Official Maalchat REST API documentation, production credentials, and route paths have not yet been supplied.
- **Endpoints currently mapped**: None (all 7 `endpointMap` keys default to empty and must be filled from official docs before activation):
  - `healthPath` (`UNVERIFIED / REQUIRED`)
  - `participantsPath` (`UNVERIFIED / REQUIRED`)
  - `verifyBeneficiaryPath` (`UNVERIFIED / REQUIRED`)
  - `preTransferPath` (`OPTIONAL`)
  - `executeTransferPath` (`UNVERIFIED / REQUIRED`)
  - `inquireTransactionPath` (`UNVERIFIED / REQUIRED`)
  - `refundTransferPath` (`UNSUPPORTED_OR_UNVERIFIED` by default)

### B. `palpay_iburaq` — PalPay iBuraq IPS
- **Base URL**: `https://mahfazatim2.palpay.ps/api/v1.0` (derived from APK network analysis).
- **Status (`baseUrlVerified`)**: `false` — Requires official PalPay/PMA production credentials and verified execute endpoint.
- **APK-observed endpoint paths (require production auth verification)**:
  - `healthPath`: `/iBuraq/dashboardDetails`
  - `participantsPath`: `/iBuraq/participants`
  - `verifyBeneficiaryPath`: `/iBuraq/checkReceiverAccount`
  - `inquireTransactionPath`: `/iBuraq/clientTransList`
  - `refundTransferPath`: `/iBuraq/confirmRecallRequest`
  - `executeTransferPath`: **MISSING / NOT OBSERVED** — Must be supplied from official PalPay API docs before transfer execution is permitted.

## 3. Canonical Status Normalization
Implemented in `normalizeIpsProviderStatus()` (`src/modules/ips/utils/ips.errors.ts`):
- **HTTP 200 alone NEVER forces `SUCCESS`**.
- Explicit `SUCCESS` / `SUCCEEDED` / `SUCCESSFUL` / `COMPLETED` / `SETTLED` / `ACSC` / `ACCP` -> `SUCCESS`
- `FAILED` / `FAIL` / `REJECTED` / `DECLINED` / `ERROR` / `CANCELLED` (or HTTP 4xx excluding 408/429) -> `FAILED`
- `PENDING` / `QUEUED` / `WAITING` / `WAIT` -> `PENDING`
- `PROCESSING` / `IN_PROGRESS` / `SUBMITTED` / `DISPATCHING` -> `PROCESSING`
- `CREATED` / `INITIATED` -> `CREATED`
- `REVERSED` / `REFUNDED` / `ROLLED_BACK` / `RECALL_COMPLETED` -> `REVERSED`
- Network errors, timeouts (HTTP 0 / 408 / 504), 5xx, 429, or ambiguous HTTP 200 JSON without explicit confirmation -> **`UNKNOWN`** (funds remain held in escrow pending `inquireIpsTransaction` or verified Webhook).
