import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BiometricCredentialRecord {
  credentialId: string; // base64url
  uid: string;
  email: string;
  deviceLabel: string;
  authenticatorType: 'FACE_ID' | 'FINGERPRINT' | 'PLATFORM_PASSKEY';
  publicKeySpkiBase64: string;
  alg: number; // -7 (ES256), -257 (RS256)
  signCount: number;
  createdAtIso: string;
  lastUsedAtIso?: string;
}

interface PendingChallenge {
  challenge: string; // base64url
  uid: string;
  purpose: 'REGISTER' | 'LOGIN' | 'TX_CONFIRM';
  expiresAtMs: number;
  txSummary?: string;
}

interface BiometricStore {
  version: number;
  credentials: BiometricCredentialRecord[];
}

const BIOMETRIC_STORE_PATH = '/tmp/rukn_webauthn_v1.enc';
const pendingChallenges = new Map<string, PendingChallenge>();

function getStoreKey(): Buffer {
  const seed = process.env.RUKN_HMAC_SECRET || 'rukn-webauthn-store-secret-v1';
  return crypto.createHash('sha256').update(seed).digest();
}

function loadStore(): BiometricStore {
  try {
    if (!fs.existsSync(BIOMETRIC_STORE_PATH)) {
      return { version: 1, credentials: [] };
    }
    const raw = JSON.parse(fs.readFileSync(BIOMETRIC_STORE_PATH, 'utf8'));
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getStoreKey(),
      Buffer.from(raw.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(raw.tag, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(raw.ciphertext, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(plain) as BiometricStore;
    return {
      version: parsed.version || 1,
      credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [],
    };
  } catch {
    return { version: 1, credentials: [] };
  }
}

function saveStore(store: BiometricStore): void {
  try {
    fs.mkdirSync(path.dirname(BIOMETRIC_STORE_PATH), { recursive: true });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getStoreKey(), iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(store), 'utf8'), cipher.final()]);
    fs.writeFileSync(
      BIOMETRIC_STORE_PATH,
      JSON.stringify({
        iv: iv.toString('hex'),
        tag: cipher.getAuthTag().toString('hex'),
        ciphertext: enc.toString('hex'),
      }),
      'utf8'
    );
  } catch {
    // ignore read-only env errors
  }
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u: string): Buffer {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64');
}

function parseOriginHostname(hostHeader?: string): string {
  const raw = String(hostHeader || 'localhost').split(':')[0].trim().toLowerCase();
  if (!raw || raw === '127.0.0.1' || raw === '0.0.0.0') return 'localhost';
  return raw;
}

function pruneExpiredChallenges(): void {
  const now = Date.now();
  for (const [k, v] of pendingChallenges.entries()) {
    if (v.expiresAtMs < now) pendingChallenges.delete(k);
  }
}

export function createRegistrationOptions(params: {
  uid: string;
  email: string;
  displayName: string;
  hostHeader?: string;
}): {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: 'public-key'; alg: number }>;
  timeout: number;
  authenticatorSelection: {
    authenticatorAttachment: 'platform';
    userVerification: 'required';
    residentKey: 'preferred';
  };
  excludeCredentials: Array<{ id: string; type: 'public-key' }>;
} {
  pruneExpiredChallenges();
  const challenge = toBase64Url(crypto.randomBytes(32));
  pendingChallenges.set(`REG:${params.uid}:${challenge}`, {
    challenge,
    uid: params.uid,
    purpose: 'REGISTER',
    expiresAtMs: Date.now() + 5 * 60 * 1000,
  });

  const store = loadStore();
  const existing = store.credentials.filter((c) => c.uid === params.uid);

  return {
    challenge,
    rp: {
      name: 'RUKN WALLET | محفظة الركن المالية',
      id: parseOriginHostname(params.hostHeader),
    },
    user: {
      id: toBase64Url(Buffer.from(params.uid, 'utf8')),
      name: params.email || params.uid,
      displayName: params.displayName || 'RUKN Citizen',
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 }, // ES256 (ECDSA P-256)
      { type: 'public-key', alg: -257 }, // RS256
    ],
    timeout: 60000,
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
    excludeCredentials: existing.map((c) => ({ id: c.credentialId, type: 'public-key' as const })),
  };
}

export function verifyAndStoreRegistration(params: {
  uid: string;
  email: string;
  credentialId: string;
  clientDataJSON: string; // base64url
  attestationObject?: string; // base64url
  publicKeySpkiBase64?: string; // browser getPublicKey() SPKI
  alg?: number;
  deviceLabel?: string;
  authenticatorType?: 'FACE_ID' | 'FINGERPRINT' | 'PLATFORM_PASSKEY';
}): BiometricCredentialRecord {
  const clientDataRaw = fromBase64Url(params.clientDataJSON).toString('utf8');
  const clientData = JSON.parse(clientDataRaw) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (clientData.type !== 'webauthn.create') {
    throw new Error('نوع استجابة WebAuthn غير صالح للتسجيل');
  }
  const key = `REG:${params.uid}:${clientData.challenge || ''}`;
  const challengeEntry = pendingChallenges.get(key);
  if (!challengeEntry || challengeEntry.expiresAtMs < Date.now()) {
    throw new Error('انتهت صلاحية تحدي التسجيل البيومتري — يرجى إعادة المحاولة');
  }
  pendingChallenges.delete(key);

  if (!params.credentialId || !params.publicKeySpkiBase64) {
    throw new Error('بيانات المفتاح العام للمصادقة البيومترية (SPKI) ناقصة');
  }

  // Validate SPKI key can actually be imported by Node crypto
  const der = Buffer.from(params.publicKeySpkiBase64, 'base64');
  crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });

  const store = loadStore();
  const filtered = store.credentials.filter((c) => c.credentialId !== params.credentialId);
  const record: BiometricCredentialRecord = {
    credentialId: params.credentialId,
    uid: params.uid,
    email: params.email,
    deviceLabel: (params.deviceLabel || 'جهاز شخصي موثق (FaceID / Fingerprint)').slice(0, 80),
    authenticatorType: params.authenticatorType || 'PLATFORM_PASSKEY',
    publicKeySpkiBase64: params.publicKeySpkiBase64,
    alg: params.alg || -7,
    signCount: 0,
    createdAtIso: new Date().toISOString(),
  };
  filtered.push(record);
  store.credentials = filtered;
  saveStore(store);
  return record;
}

export function createAuthenticationOptions(params: {
  uid: string;
  purpose?: 'LOGIN' | 'TX_CONFIRM';
  hostHeader?: string;
  txSummary?: string;
}): {
  challenge: string;
  rpId: string;
  timeout: number;
  userVerification: 'required';
  allowCredentials: Array<{ id: string; type: 'public-key' }>;
} {
  pruneExpiredChallenges();
  const store = loadStore();
  const userCreds = store.credentials.filter((c) => c.uid === params.uid);
  if (userCreds.length === 0) {
    throw new Error('لا توجد بصمة أو معرف وجه مسجل لهذا الحساب بعد');
  }

  const challenge = toBase64Url(crypto.randomBytes(32));
  const purpose = params.purpose || 'TX_CONFIRM';
  pendingChallenges.set(`AUTH:${params.uid}:${challenge}`, {
    challenge,
    uid: params.uid,
    purpose,
    expiresAtMs: Date.now() + 5 * 60 * 1000,
    txSummary: params.txSummary,
  });

  return {
    challenge,
    rpId: parseOriginHostname(params.hostHeader),
    timeout: 60000,
    userVerification: 'required',
    allowCredentials: userCreds.map((c) => ({ id: c.credentialId, type: 'public-key' as const })),
  };
}

export function verifyBiometricAssertion(params: {
  uid: string;
  credentialId: string;
  clientDataJSON: string; // base64url
  authenticatorData: string; // base64url
  signature: string; // base64url
}): {
  verified: boolean;
  purpose: 'REGISTER' | 'LOGIN' | 'TX_CONFIRM';
  credentialId: string;
  verifiedAtIso: string;
  biometricToken: string;
} {
  const clientDataBuf = fromBase64Url(params.clientDataJSON);
  const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
    type?: string;
    challenge?: string;
  };
  if (clientData.type !== 'webauthn.get') {
    throw new Error('نوع استجابة التحقق البيومتري غير صالح');
  }

  const key = `AUTH:${params.uid}:${clientData.challenge || ''}`;
  const challengeEntry = pendingChallenges.get(key);
  if (!challengeEntry || challengeEntry.expiresAtMs < Date.now()) {
    throw new Error('انتهت صلاحية التحدي البيومتري');
  }
  pendingChallenges.delete(key);

  const store = loadStore();
  const cred = store.credentials.find(
    (c) => c.uid === params.uid && c.credentialId === params.credentialId
  );
  if (!cred) {
    throw new Error('جهاز البصمة غير مسجل أو تم إلغاؤه');
  }

  const authDataBuf = fromBase64Url(params.authenticatorData);
  if (authDataBuf.length < 37) {
    throw new Error('بيانات AuthenticatorData غير صالحة');
  }
  const flags = authDataBuf[32];
  const userPresent = Boolean(flags & 0x01);
  if (!userPresent) {
    throw new Error('لم يتم التحقق من حضور المستخدم البيومتري');
  }
  const signCount = authDataBuf.readUInt32BE(33);
  if (cred.signCount > 0 && signCount > 0 && signCount <= cred.signCount) {
    throw new Error('تحذير أمني: عداد التوقيع البيومتري غير متسلسل (إعادة تشغيل محتملة)');
  }

  const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedPayload = Buffer.concat([authDataBuf, clientDataHash]);
  const signatureBuf = fromBase64Url(params.signature);
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(cred.publicKeySpkiBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });

  const isValid = crypto.verify('sha256', signedPayload, publicKey, signatureBuf);
  if (!isValid) {
    throw new Error('فشل التحقق التشفيري من التوقيع البيومتري');
  }

  cred.signCount = Math.max(cred.signCount, signCount);
  const nowIso = new Date().toISOString();
  cred.lastUsedAtIso = nowIso;
  saveStore(store);

  const biometricToken = crypto
    .createHmac('sha256', getStoreKey())
    .update(`${params.uid}:${cred.credentialId}:${nowIso}`)
    .digest('hex');

  return {
    verified: true,
    purpose: challengeEntry.purpose,
    credentialId: cred.credentialId,
    verifiedAtIso: nowIso,
    biometricToken,
  };
}

export function listUserBiometricCredentials(uid: string): Array<Omit<BiometricCredentialRecord, 'publicKeySpkiBase64'>> {
  const store = loadStore();
  return store.credentials
    .filter((c) => c.uid === uid)
    .map(({ publicKeySpkiBase64: _removed, ...rest }) => rest);
}

export function revokeUserBiometricCredential(uid: string, credentialId: string): boolean {
  const store = loadStore();
  const before = store.credentials.length;
  store.credentials = store.credentials.filter(
    (c) => !(c.uid === uid && c.credentialId === credentialId)
  );
  if (store.credentials.length !== before) {
    saveStore(store);
    return true;
  }
  return false;
}
