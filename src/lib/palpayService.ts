import {
  collection,
  doc,
  getDoc,
  increment,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  limit,
} from 'firebase/firestore';
import { db, getAuthHeaders, handleFirestoreError, OperationType } from './firebase';
import { parseApiJson } from './httpClient';
import { Currency } from './ledgerEngine';

export type PalPayEnvironment = 'SANDBOX' | 'PRODUCTION';
export type PalPayOperationSource = 'SANDBOX_SIMULATION' | 'SANDBOX_API' | 'PRODUCTION_API';
export type PalPayTransferWorkflow = 'PAY_TO_FRIEND' | 'DIRECT_TRANSFER';
export type PalPayTxStatus =
  | 'Pending'
  | 'Processing'
  | 'Successful'
  | 'Failed'
  | 'Reversed'
  | 'Unknown';

export interface PalPayIntegrationDoc {
  integrationId: string;
  environment: PalPayEnvironment;
  enabled: boolean;
  simulationMode?: boolean;
  baseUrl: string;
  apiVersion: string;
  authMode: string;
  sourceHeader?: string;
  hisabiVer?: string;
  timeoutMs: number;
  maxRetries?: number;
  strictTls?: boolean;
  hasCredentials: boolean;
  connectionStatus: 'CONNECTED' | 'ERROR' | 'UNCONFIGURED' | 'TESTING';
  lastTestIso?: string;
  lastSyncIso?: string;
  lastLatencyMs?: number;
  lastHttpStatus?: number;
  lastError?: string;
  successCount: number;
  failureCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayAccountDoc {
  accountId: string;
  palpayAccountNo: string;
  accountTitle: string;
  currency: Currency;
  environment: PalPayEnvironment;
  accountType: string;
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';
  linkedWalletUid?: string;
  lastSyncedIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayBeneficiaryDoc {
  beneficiaryId: string;
  ownerUid: string;
  transferType: PalPayTransferWorkflow;
  identifier: string;
  verifiedName: string;
  nameAvailable?: boolean;
  bankNumber?: string;
  destinationCode?: string;
  destinationLabel?: string;
  environment: PalPayEnvironment;
  verified: boolean;
  source: PalPayOperationSource;
  lastVerifiedIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function validatePalPayMobileNumber(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const mapped = String(raw || '')
    .trim()
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS_MAP[ch] ?? ch);
  const stripped = mapped.replace(/[\s\-().]/g, '');
  if (!stripped || !/^\+?\d+$/.test(stripped)) {
    return { valid: false, normalized: '', error: 'يرجى مراجعة رقم الهاتف' };
  }
  let digits = stripped.startsWith('+') ? stripped.slice(1) : stripped;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if ((digits.startsWith('970') || digits.startsWith('972')) && digits.length === 12) {
    digits = `0${digits.slice(3)}`;
  } else if ((digits.startsWith('970') || digits.startsWith('972')) && digits.length === 13 && digits[3] === '0') {
    digits = digits.slice(3);
  } else if (digits.length === 9 && digits.startsWith('5')) {
    digits = `0${digits}`;
  }
  if (!/^05\d{8}$/.test(digits)) {
    return { valid: false, normalized: '', error: 'يرجى مراجعة رقم الهاتف' };
  }
  return { valid: true, normalized: digits };
}

export interface PalPayTransferRequestDoc {
  requestId: string;
  ownerUid: string;
  environment: PalPayEnvironment;
  transferType: PalPayTransferWorkflow;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  totalAmountMinor: number;
  currency: Currency;
  description?: string;
  operationRef: string;
  providerRequestToken: string;
  idempotencyKey: string;
  status: 'REQUESTED' | 'AWAITING_CONFIRMATION' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED' | 'FAILED';
  source: PalPayOperationSource;
  expiresAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayTransactionDoc {
  txId: string;
  requestId: string;
  ownerUid: string;
  palpayReference: string;
  senderAccount: string;
  beneficiaryAccount: string;
  beneficiaryName: string;
  transferType: PalPayTransferWorkflow;
  amountMinor: number;
  feeMinor: number;
  totalAmountMinor: number;
  currency: Currency;
  description?: string;
  idempotencyKey: string;
  environment: PalPayEnvironment;
  status: PalPayTxStatus;
  responseMessage: string;
  source: PalPayOperationSource;
  httpStatus?: number;
  latencyMs?: number;
  executedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayApiLogDoc {
  logId: string;
  actorUid: string;
  environment: PalPayEnvironment;
  endpointPath: string;
  httpMethod: 'POST' | 'GET';
  operationName: string;
  requestSummary: string;
  responseSummary: string;
  httpStatus: number;
  latencyMs: number;
  outcome: 'SUCCESS' | 'FAILED' | 'ERROR';
  source: PalPayOperationSource;
  correlationRef?: string;
  createdAt?: Timestamp;
}

export interface PalPayReconciliationDoc {
  reconId: string;
  txId: string;
  palpayReference: string;
  environment: PalPayEnvironment;
  internalAmountMinor: number;
  providerAmountMinor: number;
  currency: Currency;
  internalStatus: PalPayTxStatus;
  providerStatus: string;
  matchStatus: 'MATCHED' | 'MISMATCH' | 'MISSING_ON_PROVIDER' | 'PENDING_CHECK';
  discrepancyNote?: string;
  checkedByUid: string;
  checkedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayIntegrationSettingsDoc {
  settingId: string;
  activeEnvironment: PalPayEnvironment;
  sandboxSimulationEnabled: boolean;
  strictIdempotencyEnabled: boolean;
  requireConfirmationScreen: boolean;
  requireStatusCheckBeforeRetry: boolean;
  strictTls?: boolean;
  apiVersion?: string;
  defaultCurrency: Currency;
  connectTimeoutMs: number;
  readTimeoutMs: number;
  maxRetries: number;
  updatedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PalPayEndpointCatalogItem {
  id: string;
  method: 'POST';
  path: string;
  fullRelativePath: string;
  category: string;
  arabicTitle: string;
  extractedSource: 'ANDROID_APK_ANALYSIS';
  requiresOfficialVerification: boolean;
}

export interface PalPaySanitizedLogInput {
  endpointPath: string;
  httpMethod: 'POST' | 'GET';
  operationName: string;
  requestSummary: string;
  responseSummary: string;
  httpStatus: number;
  latencyMs: number;
  outcome: 'SUCCESS' | 'FAILED' | 'ERROR';
  source: PalPayOperationSource;
  correlationRef?: string;
}

export function subscribePalPayCollections(
  onData: {
    onIntegrations?: (rows: PalPayIntegrationDoc[]) => void;
    onSettings?: (doc: PalPayIntegrationSettingsDoc | null) => void;
    onAccounts?: (rows: PalPayAccountDoc[]) => void;
    onBeneficiaries?: (rows: PalPayBeneficiaryDoc[]) => void;
    onRequests?: (rows: PalPayTransferRequestDoc[]) => void;
    onTransactions?: (rows: PalPayTransactionDoc[]) => void;
    onLogs?: (rows: PalPayApiLogDoc[]) => void;
    onReconciliations?: (rows: PalPayReconciliationDoc[]) => void;
  }
): () => void {
  const unsubs: Array<() => void> = [];

  if (onData.onIntegrations) {
    unsubs.push(
      onSnapshot(
        collection(db, 'palpay_integrations'),
        (snap) => onData.onIntegrations!(snap.docs.map((d) => d.data() as PalPayIntegrationDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_integrations')
      )
    );
  }
  if (onData.onSettings) {
    unsubs.push(
      onSnapshot(
        doc(db, 'palpay_integration_settings', 'default'),
        (snap) => onData.onSettings!(snap.exists() ? (snap.data() as PalPayIntegrationSettingsDoc) : null),
        (err) => handleFirestoreError(err, OperationType.GET, 'palpay_integration_settings/default')
      )
    );
  }
  if (onData.onAccounts) {
    unsubs.push(
      onSnapshot(
        collection(db, 'palpay_accounts'),
        (snap) => onData.onAccounts!(snap.docs.map((d) => d.data() as PalPayAccountDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_accounts')
      )
    );
  }
  if (onData.onBeneficiaries) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_beneficiaries'), orderBy('updatedAt', 'desc'), limit(40)),
        (snap) => onData.onBeneficiaries!(snap.docs.map((d) => d.data() as PalPayBeneficiaryDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_beneficiaries')
      )
    );
  }
  if (onData.onRequests) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_transfer_requests'), orderBy('createdAt', 'desc'), limit(40)),
        (snap) => onData.onRequests!(snap.docs.map((d) => d.data() as PalPayTransferRequestDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_transfer_requests')
      )
    );
  }
  if (onData.onTransactions) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_transactions'), orderBy('createdAt', 'desc'), limit(80)),
        (snap) => onData.onTransactions!(snap.docs.map((d) => d.data() as PalPayTransactionDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_transactions')
      )
    );
  }
  if (onData.onLogs) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_api_logs'), orderBy('createdAt', 'desc'), limit(60)),
        (snap) => onData.onLogs!(snap.docs.map((d) => d.data() as PalPayApiLogDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_api_logs')
      )
    );
  }
  if (onData.onReconciliations) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'palpay_reconciliation'), orderBy('createdAt', 'desc'), limit(60)),
        (snap) => onData.onReconciliations!(snap.docs.map((d) => d.data() as PalPayReconciliationDoc)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'palpay_reconciliation')
      )
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function appendPalPayApiLog(params: {
  actorUid: string;
  environment: PalPayEnvironment;
  log: PalPaySanitizedLogInput;
}): Promise<void> {
  const logId = `ppy_log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  try {
    await setDoc(doc(db, 'palpay_api_logs', logId), {
      logId,
      actorUid: params.actorUid,
      environment: params.environment,
      endpointPath: String(params.log.endpointPath || '/palpayaccount').slice(0, 160),
      httpMethod: params.log.httpMethod === 'GET' ? 'GET' : 'POST',
      operationName: String(params.log.operationName || 'PALPAY_CALL').slice(0, 80),
      requestSummary: String(params.log.requestSummary || '{}').slice(0, 600),
      responseSummary: String(params.log.responseSummary || '{}').slice(0, 600),
      httpStatus: Math.max(0, Math.min(999, Math.trunc(Number(params.log.httpStatus || 0)))),
      latencyMs: Math.max(0, Math.trunc(Number(params.log.latencyMs || 0))),
      outcome: params.log.outcome,
      source: params.log.source,
      ...(params.log.correlationRef ? { correlationRef: params.log.correlationRef.slice(0, 80) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-blocking secondary telemetry write
  }
}

export async function fetchPalPayEndpointsCatalog() {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/endpoints', { headers });
  const json = await parseApiJson(res, 'تعذر تحميل مواصفات PalPay');
  if (!res.ok) throw new Error(json?.error || 'تعذر تحميل مواصفات PalPay');
  return json as {
    ok: boolean;
    sandbox: Record<string, unknown>;
    production: Record<string, unknown>;
    railPalPayLinked?: boolean;
    endpoints: PalPayEndpointCatalogItem[];
    notice: string;
  };
}

export async function savePalPayIntegrationConfig(params: {
  adminUid: string;
  environment: PalPayEnvironment;
  enabled: boolean;
  simulationMode: boolean;
  baseUrl: string;
  apiVersion?: string;
  authMode: 'PALPAY_V1' | 'BEARER' | 'API_KEY_HEADER' | 'HMAC_SHA256';
  sourceHeader: string;
  hisabiVer: string;
  deviceUdid: string;
  timeoutMs: number;
  maxRetries?: number;
  strictTls?: boolean;
  syncCitizenRail?: boolean;
  apiKey?: string;
  userToken?: string;
  hmacSecret?: string;
  existingIntegration?: PalPayIntegrationDoc | null;
  existingSettings?: PalPayIntegrationSettingsDoc | null;
}): Promise<{ ok: boolean; hasCredentials: boolean; syncedToCitizenRail: boolean }> {
  const cleanApiVersion = ((params.apiVersion || '/api/v1.0').trim() || '/api/v1.0').slice(0, 30);
  const safeMaxRetries = Math.min(5, Math.max(0, Math.trunc(Number(params.maxRetries ?? 1))));
  const safeStrictTls = params.environment === 'PRODUCTION' ? true : params.strictTls !== false;
  const safeSimulation = params.environment === 'SANDBOX' ? Boolean(params.simulationMode) : false;

  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/configure', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.environment,
      enabled: params.enabled,
      simulationMode: safeSimulation,
      baseUrl: params.baseUrl,
      apiVersion: cleanApiVersion,
      authMode: params.authMode,
      sourceHeader: params.sourceHeader,
      hisabiVer: params.hisabiVer,
      deviceUdid: params.deviceUdid,
      timeoutMs: params.timeoutMs,
      maxRetries: safeMaxRetries,
      strictTls: safeStrictTls,
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
      ...(params.userToken ? { userToken: params.userToken } : {}),
      ...(params.hmacSecret ? { hmacSecret: params.hmacSecret } : {}),
    }),
  });
  const json = await parseApiJson(res, 'تعذر حفظ إعدادات PalPay على الخادم');
  if (!res.ok) throw new Error(json?.error || 'تعذر حفظ إعدادات PalPay على الخادم');

  const integrationId = params.environment === 'SANDBOX' ? 'palpay_sandbox' : 'palpay_production';
  const serverHasRealCreds = Boolean(json.config?.hasCredentials);
  const hasCreds = Boolean(serverHasRealCreds || safeSimulation);

  try {
    const intRef = doc(db, 'palpay_integrations', integrationId);
    const existingIntDoc = params.existingIntegration || (await getDoc(intRef)).data() || null;

    if (existingIntDoc) {
      await updateDoc(intRef, {
        enabled: params.enabled,
        simulationMode: safeSimulation,
        baseUrl: params.baseUrl.trim().slice(0, 300),
        apiVersion: cleanApiVersion,
        authMode: params.authMode,
        ...(params.sourceHeader ? { sourceHeader: params.sourceHeader.slice(0, 40) } : {}),
        ...(params.hisabiVer ? { hisabiVer: params.hisabiVer.slice(0, 40) } : {}),
        timeoutMs: Math.max(1000, Math.min(120000, Math.trunc(params.timeoutMs))),
        maxRetries: safeMaxRetries,
        strictTls: safeStrictTls,
        hasCredentials: hasCreds,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(intRef, {
        integrationId,
        environment: params.environment,
        enabled: params.enabled,
        simulationMode: safeSimulation,
        baseUrl: params.baseUrl.trim().slice(0, 300),
        apiVersion: cleanApiVersion,
        authMode: params.authMode,
        ...(params.sourceHeader ? { sourceHeader: params.sourceHeader.slice(0, 40) } : {}),
        ...(params.hisabiVer ? { hisabiVer: params.hisabiVer.slice(0, 40) } : {}),
        timeoutMs: Math.max(1000, Math.min(120000, Math.trunc(params.timeoutMs))),
        maxRetries: safeMaxRetries,
        strictTls: safeStrictTls,
        hasCredentials: hasCreds,
        connectionStatus: hasCreds ? 'CONNECTED' : 'UNCONFIGURED',
        successCount: 0,
        failureCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const settingsRef = doc(db, 'palpay_integration_settings', 'default');
    const settingsSnap = params.existingSettings ? null : await getDoc(settingsRef);
    const settingsExists = Boolean(params.existingSettings || settingsSnap?.exists());
    const settingsPayload = {
      activeEnvironment: params.environment,
      sandboxSimulationEnabled: safeSimulation,
      strictIdempotencyEnabled: true,
      requireConfirmationScreen: true,
      requireStatusCheckBeforeRetry: true,
      strictTls: safeStrictTls,
      apiVersion: cleanApiVersion,
      defaultCurrency: 'ILS',
      connectTimeoutMs: Math.max(1000, Math.min(60000, Math.trunc(params.timeoutMs))),
      readTimeoutMs: Math.max(1000, Math.min(120000, Math.trunc(params.timeoutMs))),
      maxRetries: safeMaxRetries,
      updatedByUid: params.adminUid,
      updatedAt: serverTimestamp(),
    };

    if (settingsExists) {
      await updateDoc(settingsRef, settingsPayload);
    } else {
      await setDoc(settingsRef, {
        settingId: 'default',
        ...settingsPayload,
        createdAt: serverTimestamp(),
      });
    }

    // Inter-Wallet Linking: ONLY Production PalPay config syncs with Citizen external_wallet_rails/rail_palpay
    if (params.environment === 'PRODUCTION' && params.syncCitizenRail !== false) {
      const railRef = doc(db, 'external_wallet_rails', 'rail_palpay');
      const railSnap = await getDoc(railRef);
      const cleanBaseUrl = params.baseUrl.trim().replace(/\/+$/, '');
      const fullApiEndpoint = (cleanBaseUrl.includes('/api/') ? cleanBaseUrl : `${cleanBaseUrl}${cleanApiVersion}`).slice(0, 300);
      const railEnabled = Boolean(params.enabled && serverHasRealCreds);
      if (railSnap.exists()) {
        await updateDoc(railRef, {
          apiEndpoint: fullApiEndpoint,
          authMode: params.authMode,
          enabled: railEnabled,
          hasCredentials: serverHasRealCreds,
          connectionStatus: serverHasRealCreds ? 'CONNECTED' : 'UNCONFIGURED',
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(railRef, {
          railId: 'rail_palpay',
          walletName: 'محفظة بال بي (PalPay)',
          walletCode: 'PALPAY',
          apiEndpoint: fullApiEndpoint,
          authMode: params.authMode,
          supportedCurrencies: ['ILS', 'USD', 'JOD'],
          feeMinor: 100,
          enabled: railEnabled,
          connectionStatus: serverHasRealCreds ? 'CONNECTED' : 'UNCONFIGURED',
          hasCredentials: serverHasRealCreds,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `palpay_integrations/${integrationId}`);
  }

  return {
    ok: true,
    hasCredentials: hasCreds,
    syncedToCitizenRail: Boolean(json.syncedToCitizenRail),
  };
}

export async function runPalPayConnectionTest(params: {
  adminUid: string;
  environment: PalPayEnvironment;
  existingIntegration?: PalPayIntegrationDoc | null;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/test-connection', {
    method: 'POST',
    headers,
    body: JSON.stringify({ environment: params.environment }),
  });
  const json = await parseApiJson(res, 'تعذر تنفيذ اختبار الاتصال مع PalPay');
  if (!res.ok) throw new Error(json?.error || 'تعذر تنفيذ اختبار الاتصال مع PalPay');

  const integrationId = params.environment === 'SANDBOX' ? 'palpay_sandbox' : 'palpay_production';
  const nowIso = new Date().toISOString();
  const intRef = doc(db, 'palpay_integrations', integrationId);
  const existingDoc = params.existingIntegration || (await getDoc(intRef)).data() || null;

  if (existingDoc) {
    await updateDoc(intRef, {
      connectionStatus: json.connectionStatus || (json.ok ? 'CONNECTED' : 'ERROR'),
      lastTestIso: nowIso,
      lastLatencyMs: Math.max(0, Math.trunc(Number(json.latencyMs || 0))),
      lastHttpStatus: Math.max(0, Math.trunc(Number(json.httpStatus || 0))),
      lastError: json.ok ? '' : String(json.message || '').slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(intRef, {
      integrationId,
      environment: params.environment,
      enabled: params.environment === 'SANDBOX',
      simulationMode: params.environment === 'SANDBOX',
      baseUrl: 'https://mahfazatim2.palpay.ps',
      apiVersion: '/api/v1.0',
      authMode: 'PALPAY_V1',
      timeoutMs: 12000,
      maxRetries: 1,
      strictTls: true,
      hasCredentials: Boolean(json.ok),
      connectionStatus: json.connectionStatus || (json.ok ? 'CONNECTED' : 'ERROR'),
      lastTestIso: nowIso,
      lastLatencyMs: Math.max(0, Math.trunc(Number(json.latencyMs || 0))),
      lastHttpStatus: Math.max(0, Math.trunc(Number(json.httpStatus || 0))),
      lastError: json.ok ? '' : String(json.message || '').slice(0, 300),
      successCount: 0,
      failureCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.environment === 'PRODUCTION') {
    const railRef = doc(db, 'external_wallet_rails', 'rail_palpay');
    const railSnap = await getDoc(railRef).catch(() => null);
    if (railSnap?.exists()) {
      await updateDoc(railRef, {
        connectionStatus: json.connectionStatus === 'CONNECTED' ? 'CONNECTED' : json.connectionStatus === 'UNCONFIGURED' ? 'UNCONFIGURED' : 'ERROR',
        lastHttpStatus: Math.max(0, Math.trunc(Number(json.httpStatus || 0))),
        lastLatencyMs: Math.max(0, Math.trunc(Number(json.latencyMs || 0))),
        lastError: json.ok ? '' : String(json.message || '').slice(0, 300),
        lastCheckedAt: nowIso,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
  }

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.adminUid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    connectionStatus: string;
    httpStatus: number;
    latencyMs: number;
    message: string;
    probes: Array<{ endpoint: string; url: string; httpStatus: number; latencyMs: number; reachable: boolean; summary: string }>;
  };
}

export async function syncPalPayAccounts(params: {
  adminUid: string;
  environment: PalPayEnvironment;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/accounts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ environment: params.environment }),
  });
  const json = await parseApiJson(res, 'تعذر مزامنة حسابات PalPay');
  if (!res.ok) throw new Error(json?.error || 'تعذر مزامنة حسابات PalPay');

  const nowIso = new Date().toISOString();
  if (Array.isArray(json.accounts)) {
    for (const acc of json.accounts) {
      const accountId = String(acc.accountId || `ppy_acc_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const accRef = doc(db, 'palpay_accounts', accountId);
      const existingAcc = await getDoc(accRef).catch(() => null);
      const accPayload = {
        accountId,
        palpayAccountNo: String(acc.palpayAccountNo || '').slice(0, 64),
        accountTitle: String(acc.accountTitle || 'PalPay Account').slice(0, 140),
        currency: (acc.currency === 'USD' || acc.currency === 'JOD' ? acc.currency : 'ILS') as Currency,
        environment: params.environment,
        accountType: String(acc.accountType || 'WALLET').slice(0, 60),
        status: (acc.status === 'SUSPENDED' || acc.status === 'INACTIVE' ? acc.status : 'ACTIVE') as 'ACTIVE' | 'INACTIVE' | 'SUSPENDED',
        lastSyncedIso: nowIso,
        updatedAt: serverTimestamp(),
      };
      if (existingAcc?.exists()) {
        await updateDoc(accRef, accPayload);
      } else {
        await setDoc(accRef, { ...accPayload, createdAt: serverTimestamp() });
      }
    }
  }

  const integrationId = params.environment === 'SANDBOX' ? 'palpay_sandbox' : 'palpay_production';
  await updateDoc(doc(db, 'palpay_integrations', integrationId), {
    lastSyncIso: nowIso,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.adminUid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    source: PalPayOperationSource;
    message: string;
    accounts: Array<{
      accountId: string;
      palpayAccountNo: string;
      accountTitle: string;
      currency: Currency;
      accountType: string;
      status: string;
      availableDisplay?: string;
    }>;
  };
}

export async function verifyAndSavePalPayBeneficiary(params: {
  uid: string;
  environment: PalPayEnvironment;
  transferType: PalPayTransferWorkflow;
  identifier: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  currency: Currency;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/verify-beneficiary', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.environment,
      transferType: params.transferType,
      identifier: params.identifier,
      bankNumber: params.bankNumber || '89',
      destinationCode: params.destinationCode || '',
      useSwitch: params.useSwitch ?? true,
      currency: params.currency,
    }),
  });
  const json = await parseApiJson(res, 'تعذر التحقق من الحساب');
  if (!res.ok) {
    throw new Error(json?.message || json?.error || 'تعذر التحقق من الحساب');
  }

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.uid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  if (json.verified) {
    const cleanIdentifier = String(json.identifier || params.identifier).trim().slice(0, 120);
    const cleanSlug = cleanIdentifier.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    const beneficiaryId = `ppy_ben_${params.environment.toLowerCase()}_${cleanSlug}`;
    const safeName = json.nameAvailable && json.verifiedName ? String(json.verifiedName).trim().slice(0, 140) : '';
    await setDoc(
      doc(db, 'palpay_beneficiaries', beneficiaryId),
      {
        beneficiaryId,
        ownerUid: params.uid,
        transferType: params.transferType,
        identifier: cleanIdentifier,
        verifiedName: safeName,
        nameAvailable: Boolean(json.nameAvailable && safeName),
        bankNumber: String(json.bankNumber || params.bankNumber || '89').slice(0, 16),
        destinationCode: String(json.destinationCode ?? params.destinationCode ?? '').slice(0, 64),
        destinationLabel: String(json.destinationLabel || '').slice(0, 140),
        environment: params.environment,
        verified: true,
        source: json.source as PalPayOperationSource,
        lastVerifiedIso: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  return json as {
    ok: boolean;
    verified: boolean;
    simulated: boolean;
    nameAvailable: boolean;
    identifier: string;
    verifiedName: string;
    bankNumber: string;
    destinationCode: string;
    destinationLabel: string;
    useSwitch: boolean;
    beneficiaryVerificationToken: string;
    errorCategory?: 'INVALID_PHONE' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE' | 'VERIFICATION_FAILED';
    source: PalPayOperationSource;
    httpStatus: number;
    latencyMs: number;
    message: string;
  };
}

export async function createAndPersistPalPayPreTransfer(params: {
  uid: string;
  environment: PalPayEnvironment;
  transferType: PalPayTransferWorkflow;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  beneficiaryVerificationToken?: string;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  amountMinor: number;
  currency: Currency;
  description: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/pre-transfer', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.environment,
      transferType: params.transferType,
      senderAccountNumber: params.senderAccountNumber,
      beneficiaryIdentifier: params.beneficiaryIdentifier,
      beneficiaryName: params.beneficiaryName,
      ...(params.beneficiaryVerificationToken
        ? { beneficiaryVerificationToken: params.beneficiaryVerificationToken }
        : {}),
      bankNumber: params.bankNumber || '89',
      destinationCode: params.destinationCode || '',
      useSwitch: params.useSwitch ?? true,
      amountMinor: params.amountMinor,
      currency: params.currency,
      description: params.description,
    }),
  });
  const json = await parseApiJson(res, 'تعذر إنشاء طلب التحويل المبدئي');
  if (!res.ok || !json.ok) {
    if (json?.sanitizedLog) {
      await appendPalPayApiLog({
        actorUid: params.uid,
        environment: params.environment,
        log: json.sanitizedLog,
      });
    }
    throw new Error(json?.message || json?.error || 'تعذر إنشاء طلب التحويل المبدئي');
  }

  await setDoc(doc(db, 'palpay_transfer_requests', json.requestId), {
    requestId: json.requestId,
    ownerUid: params.uid,
    environment: params.environment,
    transferType: params.transferType,
    senderAccountNumber: json.senderAccountNumber,
    beneficiaryIdentifier: json.beneficiaryIdentifier,
    beneficiaryName: json.beneficiaryName,
    amountMinor: json.amountMinor,
    feeMinor: json.feeMinor,
    totalAmountMinor: json.totalAmountMinor,
    currency: json.currency,
    ...(json.description ? { description: String(json.description).slice(0, 240) } : {}),
    operationRef: json.operationRef,
    providerRequestToken: json.providerRequestToken,
    idempotencyKey: json.idempotencyKey,
    status: 'AWAITING_CONFIRMATION',
    source: json.source,
    expiresAtIso: json.expiresAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.uid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    requestId: string;
    operationRef: string;
    providerRequestToken: string;
    senderAccountNumber: string;
    beneficiaryIdentifier: string;
    beneficiaryName: string;
    amountMinor: number;
    feeMinor: number;
    totalAmountMinor: number;
    currency: Currency;
    description: string;
    idempotencyKey: string;
    source: PalPayOperationSource;
    expiresAtIso: string;
    message: string;
  };
}

export async function confirmAndPersistPalPayTransfer(params: {
  uid: string;
  environment: PalPayEnvironment;
  requestId: string;
  idempotencyKey: string;
  transferType: PalPayTransferWorkflow;
  operationRef: string;
  providerRequestToken: string;
  senderAccountNumber: string;
  beneficiaryIdentifier: string;
  beneficiaryName: string;
  amountMinor: number;
  feeMinor: number;
  currency: Currency;
  description: string;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/confirm-transfer', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.environment,
      requestId: params.requestId,
      idempotencyKey: params.idempotencyKey,
      transferType: params.transferType,
      operationRef: params.operationRef,
      providerRequestToken: params.providerRequestToken,
      senderAccountNumber: params.senderAccountNumber,
      beneficiaryIdentifier: params.beneficiaryIdentifier,
      beneficiaryName: params.beneficiaryName,
      amountMinor: params.amountMinor,
      feeMinor: params.feeMinor,
      currency: params.currency,
      description: params.description,
    }),
  });
  const json = await parseApiJson(res, 'تعذر تأكيد الحوالة لدى PalPay');
  if (!res.ok) {
    throw new Error(json?.error || 'تعذر تأكيد الحوالة لدى PalPay');
  }

  const finalReqStatus =
    json.status === 'Failed' ? 'FAILED' : 'CONFIRMED';

  await updateDoc(doc(db, 'palpay_transfer_requests', params.requestId), {
    status: finalReqStatus,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  await setDoc(doc(db, 'palpay_transactions', json.txId), {
    txId: json.txId,
    requestId: params.requestId,
    ownerUid: params.uid,
    palpayReference: json.palpayReference,
    senderAccount: params.senderAccountNumber,
    beneficiaryAccount: params.beneficiaryIdentifier,
    beneficiaryName: params.beneficiaryName,
    transferType: params.transferType,
    amountMinor: json.amountMinor,
    feeMinor: json.feeMinor,
    totalAmountMinor: json.totalAmountMinor,
    currency: json.currency,
    ...(params.description ? { description: params.description.slice(0, 240) } : {}),
    idempotencyKey: params.idempotencyKey,
    environment: params.environment,
    status: json.status as PalPayTxStatus,
    responseMessage: String(json.responseMessage || '').slice(0, 300),
    source: json.source as PalPayOperationSource,
    httpStatus: Number(json.httpStatus || 0),
    latencyMs: Number(json.latencyMs || 0),
    executedAtIso: json.executedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const integrationId = params.environment === 'SANDBOX' ? 'palpay_sandbox' : 'palpay_production';
  await updateDoc(doc(db, 'palpay_integrations', integrationId), {
    ...(json.status === 'Successful'
      ? { successCount: increment(1) }
      : json.status === 'Failed'
      ? { failureCount: increment(1) }
      : {}),
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.uid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    txId: string;
    palpayReference: string;
    status: PalPayTxStatus;
    responseMessage: string;
    source: PalPayOperationSource;
    totalAmountMinor: number;
    currency: Currency;
    idempotentReplay?: boolean;
  };
}

export async function checkPalPayTxStatusBeforeRetry(params: {
  uid: string;
  tx: PalPayTransactionDoc;
}) {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/check-status', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.tx.environment,
      palpayReference: params.tx.palpayReference,
      currentStatus: params.tx.status,
    }),
  });
  const json = await parseApiJson(res, 'تعذر التحقق من الحالة');
  if (!res.ok) throw new Error(json?.error || 'تعذر التحقق من الحالة');

  if (json.resolvedStatus && json.resolvedStatus !== params.tx.status) {
    await updateDoc(doc(db, 'palpay_transactions', params.tx.txId), {
      status: json.resolvedStatus,
      responseMessage: `تحديث الحالة بعد الاستعلام: ${json.resolvedStatus}`,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  }

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.uid,
      environment: params.tx.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    resolvedStatus: PalPayTxStatus;
    foundInProviderHistory: boolean;
    retryAllowed: boolean;
    retryReason: string;
  };
}

export async function runPalPayReconciliation(params: {
  adminUid: string;
  environment: PalPayEnvironment;
  transactions: PalPayTransactionDoc[];
}) {
  const envTxs = params.transactions.filter((t) => t.environment === params.environment).slice(0, 40);
  const headers = await getAuthHeaders();
  const res = await fetch('/api/palpay/reconcile', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      environment: params.environment,
      transactions: envTxs.map((t) => ({
        txId: t.txId,
        palpayReference: t.palpayReference,
        amountMinor: t.amountMinor,
        currency: t.currency,
        status: t.status,
      })),
    }),
  });
  const json = await parseApiJson(res, 'تعذر تنفيذ التسوية المالية');
  if (!res.ok) throw new Error(json?.error || 'تعذر تنفيذ التسوية المالية');

  const nowIso = new Date().toISOString();
  if (Array.isArray(json.rows)) {
    for (const r of json.rows) {
      const reconId = `ppy_rec_${String(r.txId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      await setDoc(
        doc(db, 'palpay_reconciliation', reconId),
        {
          reconId,
          txId: r.txId,
          palpayReference: r.palpayReference,
          environment: params.environment,
          internalAmountMinor: Number(r.internalAmountMinor || 0),
          providerAmountMinor: Number(r.providerAmountMinor || 0),
          currency: r.currency || 'ILS',
          internalStatus: r.internalStatus,
          providerStatus: String(r.providerStatus || 'UNKNOWN').slice(0, 60),
          matchStatus: r.matchStatus,
          ...(r.discrepancyNote ? { discrepancyNote: String(r.discrepancyNote).slice(0, 300) } : {}),
          checkedByUid: params.adminUid,
          checkedAtIso: nowIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  }

  if (json.sanitizedLog) {
    await appendPalPayApiLog({
      actorUid: params.adminUid,
      environment: params.environment,
      log: json.sanitizedLog,
    });
  }

  return json as {
    ok: boolean;
    checkedCount: number;
    rows: Array<{
      txId: string;
      palpayReference: string;
      matchStatus: string;
      discrepancyNote: string;
    }>;
  };
}
