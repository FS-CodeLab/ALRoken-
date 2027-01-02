import { getAuthHeaders } from './firebase';
import { parseApiJson } from './httpClient';

export interface BiometricDeviceSummary {
  credentialId: string;
  uid: string;
  email: string;
  deviceLabel: string;
  authenticatorType: 'FACE_ID' | 'FINGERPRINT' | 'PLATFORM_PASSKEY';
  signCount: number;
  createdAtIso: string;
  lastUsedAtIso?: string;
}

const LOCAL_BIOMETRIC_HINT_KEY = 'rukn_biometric_enrolled_uids';

function bufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64UrlToUint8Array(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function isWebAuthnPlatformSupported(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

export function rememberBiometricHint(uid: string, enabled: boolean): void {
  try {
    const raw = localStorage.getItem(LOCAL_BIOMETRIC_HINT_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    if (enabled) map[uid] = true;
    else delete map[uid];
    localStorage.setItem(LOCAL_BIOMETRIC_HINT_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function hasLocalBiometricHint(uid: string): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_BIOMETRIC_HINT_KEY);
    if (!raw) return false;
    const map = JSON.parse(raw) as Record<string, boolean>;
    return Boolean(map[uid]);
  } catch {
    return false;
  }
}

export async function listBiometricDevices(): Promise<BiometricDeviceSummary[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/biometric/credentials', { headers });
  const json = await parseApiJson(res, 'تعذر جلب أجهزة البصمة المسجلة');
  if (!res.ok) throw new Error(json?.error || 'تعذر جلب أجهزة البصمة');
  return Array.isArray(json.credentials) ? json.credentials : [];
}

export async function registerBiometricDevice(params: {
  uid: string;
  displayName: string;
  deviceLabel?: string;
  authenticatorType?: 'FACE_ID' | 'FINGERPRINT' | 'PLATFORM_PASSKEY';
}): Promise<BiometricDeviceSummary> {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('المتصفح أو الجهاز الحالي لا يدعم مصادقة WebAuthn / البصمة الرقمية');
  }
  const headers = await getAuthHeaders();
  const optRes = await fetch('/api/biometric/register/options', {
    method: 'POST',
    headers,
    body: JSON.stringify({ displayName: params.displayName }),
  });
  const optJson = await parseApiJson(optRes, 'تعذر بدء تسجيل البصمة');
  if (!optRes.ok || !optJson.options) {
    throw new Error(optJson?.error || 'تعذر تهيئة طلب البصمة');
  }

  const o = optJson.options;
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: base64UrlToUint8Array(o.challenge).buffer as ArrayBuffer,
    rp: o.rp,
    user: {
      id: base64UrlToUint8Array(o.user.id).buffer as ArrayBuffer,
      name: o.user.name,
      displayName: o.user.displayName,
    },
    pubKeyCredParams: o.pubKeyCredParams,
    timeout: o.timeout || 60000,
    authenticatorSelection: o.authenticatorSelection,
    excludeCredentials: (o.excludeCredentials || []).map((c: { id: string }) => ({
      id: base64UrlToUint8Array(c.id).buffer as ArrayBuffer,
      type: 'public-key' as const,
    })),
    attestation: 'none',
  };

  const created = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!created) {
    throw new Error('تم إلغاء عملية تسجيل البصمة أو التعرف على الوجه');
  }

  const response = created.response as AuthenticatorAttestationResponse;
  const spkiBuffer =
    typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const alg =
    typeof response.getPublicKeyAlgorithm === 'function'
      ? response.getPublicKeyAlgorithm()
      : -7;

  if (!spkiBuffer) {
    throw new Error('متصفحك لا يوفّر المفتاح العام SPKI للتحقق التشفيري من البصمة');
  }

  const verifyRes = await fetch('/api/biometric/register/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      credentialId: created.id,
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      attestationObject: bufferToBase64Url(response.attestationObject),
      publicKeySpkiBase64: bufferToBase64(spkiBuffer),
      alg,
      deviceLabel: params.deviceLabel,
      authenticatorType: params.authenticatorType || 'PLATFORM_PASSKEY',
    }),
  });
  const verifyJson = await parseApiJson(verifyRes, 'تعذر حفظ البصمة على الخادم');
  if (!verifyRes.ok) throw new Error(verifyJson?.error || 'فشل تسجيل البصمة');

  rememberBiometricHint(params.uid, true);
  return verifyJson.credential as BiometricDeviceSummary;
}

export async function verifyWithBiometricDevice(params: {
  purpose: 'LOGIN' | 'TX_CONFIRM';
  txSummary?: string;
}): Promise<{
  verified: boolean;
  credentialId: string;
  verifiedAtIso: string;
  biometricToken: string;
}> {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('المصادقة البيومترية غير مدعومة على هذا المتصفح — استخدم رمز PIN');
  }
  const headers = await getAuthHeaders();
  const optRes = await fetch('/api/biometric/auth/options', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      purpose: params.purpose,
      txSummary: params.txSummary,
    }),
  });
  const optJson = await parseApiJson(optRes, 'تعذر طلب التحدي البيومتري');
  if (!optRes.ok || !optJson.options) {
    throw new Error(optJson?.error || 'لا توجد بصمة مسجلة لهذا الحساب');
  }

  const o = optJson.options;
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToUint8Array(o.challenge).buffer as ArrayBuffer,
    rpId: o.rpId,
    timeout: o.timeout || 60000,
    userVerification: 'required',
    allowCredentials: (o.allowCredentials || []).map((c: { id: string }) => ({
      id: base64UrlToUint8Array(c.id).buffer as ArrayBuffer,
      type: 'public-key' as const,
    })),
  };

  const assertion = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!assertion) {
    throw new Error('تم إلغاء التحقق البيومتري');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  const verifyRes = await fetch('/api/biometric/auth/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      credentialId: assertion.id,
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
    }),
  });
  const verifyJson = await parseApiJson(verifyRes, 'فشل التحقق التشفيري من البصمة');
  if (!verifyRes.ok) throw new Error(verifyJson?.error || 'فشل التحقق البيومتري');
  return verifyJson;
}

export async function revokeBiometricDevice(uid: string, credentialId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/biometric/credentials/${encodeURIComponent(credentialId)}`, {
    method: 'DELETE',
    headers,
  });
  const json = await parseApiJson(res, 'تعذر حذف البصمة');
  if (!res.ok) throw new Error(json?.error || 'تعذر إزالة جهاز البصمة');
  const remaining = await listBiometricDevices().catch(() => []);
  rememberBiometricHint(uid, remaining.length > 0);
}
