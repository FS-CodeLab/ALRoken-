# RUKN WALLET 2027 – Security Specification & Dirty Dozen TDD

## 1. Core Data & Financial Invariants
1. **Strict KYC Gate**: Citizens cannot self-approve (`kycStatus: 'VERIFIED'`) on registration or profile update. Only authorized `admins` can transition `kycStatus` to `VERIFIED` or `SUSPENDED`.
2. **Zero-Balance Multi-Currency Wallet Initialization (`ILS`, `USD`, `JOD`, `EGP`)**: Citizens may only initialize wallets with `0` minor units (`personalAvailableMinor == 0`, `aidAvailableMinor == 0`). Only `isAdmin()` or atomic verified ledger transfers can credit balances.
3. **No Self-Minting / Negative Balances**: A citizen can never increase their own wallet's available balance directly, nor spend any balance below `0` minor units.
4. **Atomic Double-Entry Ledger Binding & FX Integrity**: Every P2P/aid transfer must atomically debit the sender's wallet, credit the recipient's wallet, and post an immutable `ledger_transactions` record linked via `lastTxId` with `totalDebitMinor == amountMinor + feeMinor` (and strictly `totalDebitMinor > 0` for cross-currency `FX_EXCHANGE`).
5. **Immutable Ledger Records**: Once created, `ledger_transactions` (except admin reversal/dispute state transitions or verified webhook/SMS lifecycle patches) and `ledger_entries` cannot be modified or deleted by citizens.
6. **PII Isolation & Palestine/Egypt Onboarding Validation**: Sensitive citizen identity fields (`nationalId`, `phoneE164`, `address`, `birthDate`, `country`, `telecomOperator`) live exclusively in `/users/{uid}/private/{docId}` and are readable only by the owning citizen or authorized admins.
7. **Zero-Secret Integration Docs**: `/integrations/{providerId}`, `/external_wallet_rails/{railId}`, `/external_adapters/{adapterId}`, `/webhook_endpoints/{webhookId}`, and `/messaging_providers/{providerId}` never store plaintext API keys, certificates, or webhook secrets; only connection metadata and boolean flags (`hasCredentials`, `hasSecret`). All secrets reside strictly in the AES-256-GCM server Secret Vault.
8. **Strict Temporal & ID Validation**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), all strings have bounded `.size()`, and `createdAt`/`updatedAt` strictly match `request.time`.
9. **Immutable Security, Approval & Backup Records**: `security_events`, `user_sessions`, `approval_requests`, `backup_snapshots`, and `notifications` enforce `allow delete: if false`. Maker-checker dual approval prevents a non-root requester from approving their own request (`existing().requestedByUid != request.auth.uid`).
10. **FIDO2 / WebAuthn Biometric Authentication**: Biometric login and transaction confirmations rely exclusively on ECDSA P-256 SPKI public-key verification on the server with single-use anti-replay challenges—never trusting client-side boolean flags.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Self-KYC Escalation**: Citizen creates `/users/{uid}` with `kycStatus: "VERIFIED"`.
2. **Self-Admin Escalation**: Citizen creates `/admins/{uid}` with `role: "SUPER_ADMIN", active: true`.
3. **Self-Minting EGP/ILS Wallet**: Citizen creates `/wallets/{uid}_EGP` with `personalAvailableMinor: 1000000`.
4. **Direct Balance Inflation**: Citizen updates own `/wallets/{uid}_ILS` to increase `personalAvailableMinor` without admin or atomic debit.
5. **Negative Balance Overdraft**: Citizen updates `/wallets/{uid}_ILS` with `personalAvailableMinor: -500`.
6. **Shadow Field Injection**: Citizen updates `/users/{uid}` including a ghost field `isVipBypass: true`.
7. **Cross-User PII Snooping**: Citizen A executes `get` on `/users/{citizenB}/private/profile`.
8. **Blanket List Scraping**: Citizen A executes `list` on `/kyc_cases`, `/audit_logs`, `/security_events`, or `/backup_snapshots`.
9. **Ledger & Security Log Tampering**: Citizen updates or deletes an existing `/ledger_transactions/{txId}`, `/ledger_entries/{entryId}`, or `/security_events/{eventId}`.
10. **Unbacked Recipient Credit**: Citizen A updates Citizen B's `/wallets/{citizenB}_ILS` without a matching atomic `ledger_transactions/{lastTxId}` debiting Citizen A.
11. **Timestamp Forgery**: Client creates `/support_tickets/{id}` with backdated `createdAt` not equal to `request.time`.
12. **Resource Exhaustion / ID Poisoning**: Client writes document with 500-char ID or 10KB string field exceeding schema bounds.
13. **Self-Approval Bypass**: Staff admin attempts to approve their own `/approval_requests/{id}` where `requestedByUid == request.auth.uid`.
14. **Self-Limit Escalation**: Citizen attempts to raise their own `dailyTransferLimitMinor` or `monthlyTransferLimitMinor` on `/users/{uid}`.
