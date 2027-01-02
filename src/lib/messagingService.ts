import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { OperationType, db, getAuthHeaders, handleFirestoreError } from './firebase';
import { parseApiJson } from './httpClient';
import {
  TWEETSMS_DEFAULT_PROVIDER_META,
  validateMessagingHttpsUrl,
  type MessagingAuthType,
  type MessagingConnectionStatus,
  type MessagingContentType,
  type MessagingEnvironment,
  type MessagingHttpMethod,
  type MessagingProviderDoc,
  type MessagingSecretInput,
  type MessagingServiceType,
} from './providers/smsProviderAdapter';

export type {
  MessagingAuthType,
  MessagingConnectionStatus,
  MessagingContentType,
  MessagingEnvironment,
  MessagingHttpMethod,
  MessagingProviderDoc,
  MessagingSecretInput,
  MessagingServiceType,
};

export interface MessagingProviderUpsertInput {
  providerId?: string;
  providerName: string;
  companyName: string;
  serviceType: MessagingServiceType;
  accountName?: string;
  senderId?: string;
  senderName?: string;
  baseUrl: string;
  apiEndpoint?: string;
  httpMethod: MessagingHttpMethod;
  authType: MessagingAuthType;
  contentType: MessagingContentType;
  environment: MessagingEnvironment;
  enabled: boolean;
  isDefault?: boolean;
  notes?: string;
}

export interface ServerVaultStatusEntry {
  providerId: string;
  hasCredentials: boolean;
  maskedKeyTail?: string;
  rotatedCount?: number;
  updatedAt?: string;
}

function makeProviderId(name: string): string {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 7);
  return `sms_${slug || 'gateway'}_${rand}`.slice(0, 80);
}

async function writeMessagingAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetId: string;
  reason?: string;
  outcome?: 'SUCCESS' | 'DENIED' | 'FAILED';
}): Promise<void> {
  try {
    const logId = `log_msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await setDoc(doc(db, 'audit_logs', logId), {
      logId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: 'SUPER_ADMIN',
      action: params.action.slice(0, 80),
      targetType: 'MESSAGING_PROVIDER',
      targetId: params.targetId.slice(0, 128),
      ...(params.reason ? { reason: params.reason.slice(0, 300) } : {}),
      outcome: params.outcome || 'SUCCESS',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit trail fallback
  }
}

export async function ensureDefaultMessagingProviderSeeded(adminUid: string): Promise<void> {
  try {
    const ref = doc(db, 'messaging_providers', TWEETSMS_DEFAULT_PROVIDER_META.providerId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...TWEETSMS_DEFAULT_PROVIDER_META,
        enabled: true,
        isDefault: true,
        connectionStatus: 'UNCONFIGURED',
        hasCredentials: false,
        sentCount: 0,
        successCount: 0,
        failedCount: 0,
        createdByUid: adminUid,
        updatedByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'messaging_providers');
  }
}

export async function listMessagingProviders(): Promise<MessagingProviderDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'messaging_providers')));
    return snap.docs
      .map((d) => d.data() as MessagingProviderDoc)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.providerName.localeCompare(b.providerName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'messaging_providers');
  }
}

export function subscribeMessagingProviders(
  onUpdate: (items: MessagingProviderDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'messaging_providers')),
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as MessagingProviderDoc)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.providerName.localeCompare(b.providerName));
      onUpdate(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function fetchMessagingVaultStatus(): Promise<Record<string, ServerVaultStatusEntry>> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/messaging/providers/vault-status', {
    method: 'GET',
    headers,
  });
  const data = await parseApiJson<{ ok: boolean; providers?: ServerVaultStatusEntry[]; error?: string }>(
    res,
    'تعذر جلب حالة خزنة الأسرار لمزودي الرسائل'
  );
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'تعذر جلب حالة خزنة الأسرار لمزودي الرسائل');
  }
  const map: Record<string, ServerVaultStatusEntry> = {};
  for (const item of data.providers || []) {
    map[item.providerId] = item;
  }
  return map;
}

export async function saveMessagingProviderMetadata(
  input: MessagingProviderUpsertInput,
  actorUid: string,
  actorEmail: string,
  vaultStatusOverride?: { hasCredentials?: boolean; maskedKeyTail?: string }
): Promise<string> {
  const urlCheck = validateMessagingHttpsUrl(input.baseUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    throw new Error(urlCheck.errorAr || 'رابط HTTPS غير صالح');
  }

  const providerId =
    input.providerId && /^[a-zA-Z0-9_-]{2,128}$/.test(input.providerId)
      ? input.providerId
      : makeProviderId(input.providerName);

  const ref = doc(db, 'messaging_providers', providerId);
  const existingSnap = await getDoc(ref);
  const existing = existingSnap.exists() ? (existingSnap.data() as MessagingProviderDoc) : null;

  const hasCredentials =
    vaultStatusOverride?.hasCredentials !== undefined
      ? vaultStatusOverride.hasCredentials
      : existing?.hasCredentials ?? false;

  const payload: Record<string, unknown> = {
    providerId,
    providerName: input.providerName.trim().slice(0, 120),
    companyName: input.companyName.trim().slice(0, 120),
    serviceType: input.serviceType,
    baseUrl: urlCheck.normalized.slice(0, 300),
    httpMethod: input.httpMethod,
    authType: input.authType,
    contentType: input.contentType,
    environment: input.environment,
    enabled: Boolean(input.enabled),
    isDefault: existing ? Boolean(existing.isDefault) : Boolean(input.isDefault),
    connectionStatus: existing?.connectionStatus || (hasCredentials ? 'DISCONNECTED' : 'UNCONFIGURED'),
    hasCredentials,
    sentCount: existing?.sentCount ?? 0,
    successCount: existing?.successCount ?? 0,
    failedCount: existing?.failedCount ?? 0,
    createdByUid: existing?.createdByUid || actorUid,
    updatedByUid: actorUid,
    createdAt: existing?.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.accountName?.trim()) payload.accountName = input.accountName.trim().slice(0, 120);
  if (input.senderId?.trim()) payload.senderId = input.senderId.trim().slice(0, 32);
  if (input.senderName?.trim()) payload.senderName = input.senderName.trim().slice(0, 32);
  if (input.apiEndpoint?.trim()) payload.apiEndpoint = input.apiEndpoint.trim().slice(0, 160);
  const tail = vaultStatusOverride?.maskedKeyTail || existing?.maskedKeyTail;
  if (tail) payload.maskedKeyTail = tail.slice(0, 24);
  if (input.notes?.trim()) payload.notes = input.notes.trim().slice(0, 500);
  if (existing?.lastTestIso) payload.lastTestIso = existing.lastTestIso;
  if (existing?.lastMessageIso) payload.lastMessageIso = existing.lastMessageIso;
  if (existing?.lastError) payload.lastError = existing.lastError;

  await setDoc(ref, payload);
  await writeMessagingAuditLog({
    actorUid,
    actorEmail,
    action: existing ? 'MESSAGING_PROVIDER_UPDATED' : 'MESSAGING_PROVIDER_CREATED',
    targetId: providerId,
    reason: `${payload.providerName} (${payload.environment})`,
  });

  return providerId;
}

export async function configureMessagingProviderSecretsOnServer(params: {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiEndpoint?: string;
  httpMethod: MessagingHttpMethod;
  authType: MessagingAuthType;
  contentType: MessagingContentType;
  senderName?: string;
  accountName?: string;
  secrets: MessagingSecretInput;
  actorUid: string;
  actorEmail: string;
}): Promise<{
  hasCredentials: boolean;
  maskedKeyTail: string;
  connectionStatus: MessagingConnectionStatus;
  accountName?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/messaging/providers/${encodeURIComponent(params.providerId)}/configure`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        providerName: params.providerName,
        baseUrl: params.baseUrl,
        apiEndpoint: params.apiEndpoint || '',
        httpMethod: params.httpMethod,
        authType: params.authType,
        contentType: params.contentType,
        senderName: params.senderName || '',
        accountName: params.accountName || '',
        secrets: params.secrets,
      }),
    }
  );
  const data = await parseApiJson<{
    ok: boolean;
    hasCredentials?: boolean;
    maskedKeyTail?: string;
    connectionStatus?: MessagingConnectionStatus;
    accountName?: string;
    error?: string;
  }>(res, 'فشل حفظ مفاتيح المزود في خزنة الخادم');
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'فشل حفظ مفاتيح المزود في خزنة الخادم');
  }

  const ref = doc(db, 'messaging_providers', params.providerId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const patch: Record<string, unknown> = {
      hasCredentials: Boolean(data.hasCredentials),
      connectionStatus: data.connectionStatus || (data.hasCredentials ? 'CONNECTED' : 'UNCONFIGURED'),
      updatedByUid: params.actorUid,
      updatedAt: serverTimestamp(),
    };
    if (data.maskedKeyTail) patch.maskedKeyTail = data.maskedKeyTail.slice(0, 24);
    if (data.accountName) patch.accountName = data.accountName.slice(0, 120);
    await updateDoc(ref, patch);
  }

  await writeMessagingAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'MESSAGING_PROVIDER_VAULT_SEALED',
    targetId: params.providerId,
    reason: 'تم حفظ/تدوير بيانات اعتماد المزود في خزنة الخادم AES-256-GCM',
  });

  return {
    hasCredentials: Boolean(data.hasCredentials),
    maskedKeyTail: data.maskedKeyTail || '',
    connectionStatus: data.connectionStatus || 'DISCONNECTED',
    accountName: data.accountName,
  };
}

export async function testMessagingProviderConnection(params: {
  provider: MessagingProviderDoc;
  actorUid: string;
  actorEmail: string;
}): Promise<{
  ok: boolean;
  connectionStatus: MessagingConnectionStatus;
  httpStatus?: number;
  latencyMs?: number;
  balance?: number;
  message: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/messaging/providers/${encodeURIComponent(params.provider.providerId)}/test-connection`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        baseUrl: params.provider.baseUrl,
        apiEndpoint: params.provider.apiEndpoint || '',
        httpMethod: params.provider.httpMethod,
        authType: params.provider.authType,
        contentType: params.provider.contentType,
        senderName: params.provider.senderName || '',
        accountName: params.provider.accountName || '',
      }),
    }
  );
  const data = await parseApiJson<{
    ok: boolean;
    connectionStatus?: MessagingConnectionStatus;
    httpStatus?: number;
    latencyMs?: number;
    balance?: number;
    message?: string;
    error?: string;
  }>(res, 'تعذر اختبار الاتصال بمزود الرسائل');

  const nowIso = new Date().toISOString();
  const nextStatus: MessagingConnectionStatus =
    data.connectionStatus || (res.ok && data.ok ? 'CONNECTED' : 'ERROR');
  const message = data.message || data.error || (res.ok && data.ok ? 'تم الاتصال بنجاح' : 'فشل الاتصال');

  const ref = doc(db, 'messaging_providers', params.provider.providerId);
  const updatePatch: Record<string, unknown> = {
    connectionStatus: nextStatus,
    lastTestIso: nowIso,
    updatedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  };
  if (!res.ok || !data.ok) {
    updatePatch.lastError = message.slice(0, 300);
  }
  await updateDoc(ref, updatePatch).catch(() => {});

  await writeMessagingAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'MESSAGING_PROVIDER_TEST_CONNECTION',
    targetId: params.provider.providerId,
    reason: message.slice(0, 200),
    outcome: res.ok && data.ok ? 'SUCCESS' : 'FAILED',
  });

  return {
    ok: Boolean(res.ok && data.ok),
    connectionStatus: nextStatus,
    httpStatus: data.httpStatus,
    latencyMs: data.latencyMs,
    balance: data.balance,
    message,
  };
}

export async function sendMessagingProviderTestSms(params: {
  provider: MessagingProviderDoc;
  toPhoneRaw: string;
  message: string;
  actorUid: string;
  actorEmail: string;
}): Promise<{ ok: boolean; providerMessageId?: string; message: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/messaging/providers/${encodeURIComponent(params.provider.providerId)}/test-send`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        toPhoneRaw: params.toPhoneRaw,
        message: params.message,
        baseUrl: params.provider.baseUrl,
        apiEndpoint: params.provider.apiEndpoint || '',
        httpMethod: params.provider.httpMethod,
        authType: params.provider.authType,
        contentType: params.provider.contentType,
        senderName: params.provider.senderName || '',
        accountName: params.provider.accountName || '',
      }),
    }
  );
  const data = await parseApiJson<{
    ok: boolean;
    providerMessageId?: string;
    message?: string;
    error?: string;
  }>(res, 'تعذر إرسال الرسالة التجريبية');

  const ref = doc(db, 'messaging_providers', params.provider.providerId);
  const ok = Boolean(res.ok && data.ok);
  await updateDoc(ref, {
    sentCount: (params.provider.sentCount || 0) + 1,
    successCount: (params.provider.successCount || 0) + (ok ? 1 : 0),
    failedCount: (params.provider.failedCount || 0) + (ok ? 0 : 1),
    lastMessageIso: new Date().toISOString(),
    ...(!ok && (data.error || data.message)
      ? { lastError: String(data.error || data.message).slice(0, 300) }
      : {}),
    updatedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  if (!ok) {
    throw new Error(data.error || data.message || 'فشل إرسال الرسالة التجريبية');
  }

  await writeMessagingAuditLog({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'MESSAGING_PROVIDER_TEST_SMS_SENT',
    targetId: params.provider.providerId,
    reason: `Test dispatch (${params.provider.providerName})`,
  });

  return {
    ok: true,
    providerMessageId: data.providerMessageId,
    message: data.message || 'تم إرسال الرسالة التجريبية بنجاح',
  };
}

export async function setDefaultMessagingProvider(
  providerId: string,
  actorUid: string,
  actorEmail: string
): Promise<void> {
  const all = await listMessagingProviders();
  const batch = writeBatch(db);
  for (const item of all) {
    const ref = doc(db, 'messaging_providers', item.providerId);
    if (item.providerId === providerId) {
      batch.update(ref, {
        isDefault: true,
        enabled: true,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else if (item.isDefault) {
      batch.update(ref, {
        isDefault: false,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  }
  await batch.commit();
  await writeMessagingAuditLog({
    actorUid,
    actorEmail,
    action: 'MESSAGING_PROVIDER_SET_DEFAULT',
    targetId: providerId,
  });
}

export async function toggleMessagingProviderStatus(
  providerId: string,
  enabled: boolean,
  actorUid: string,
  actorEmail: string
): Promise<void> {
  await updateDoc(doc(db, 'messaging_providers', providerId), {
    enabled,
    updatedByUid: actorUid,
    updatedAt: serverTimestamp(),
  });
  await writeMessagingAuditLog({
    actorUid,
    actorEmail,
    action: enabled ? 'MESSAGING_PROVIDER_ENABLED' : 'MESSAGING_PROVIDER_DISABLED',
    targetId: providerId,
  });
}

export async function deleteNonDefaultMessagingProvider(
  providerId: string,
  actorUid: string,
  actorEmail: string
): Promise<void> {
  const ref = doc(db, 'messaging_providers', providerId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const docData = snap.data() as MessagingProviderDoc;
  if (docData.isDefault) {
    throw new Error('لا يمكن حذف المزود الافتراضي النشط. عيّن مزوداً بديلاً كافتراضي أولاً.');
  }
  await deleteDoc(ref);
  await writeMessagingAuditLog({
    actorUid,
    actorEmail,
    action: 'MESSAGING_PROVIDER_DELETED',
    targetId: providerId,
    reason: docData.providerName,
  });
}
