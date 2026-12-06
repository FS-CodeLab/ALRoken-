import crypto from 'node:crypto';
import fs from 'node:fs';
import { assertValidExternalHttpsUrl } from './externalWalletBridge.ts';

const VAULT_FILE_PATH = '/tmp/rukn_secret_vault_v1.enc';
const SEAL_KEY_FILE = '/tmp/rukn_verified_seal.key';

export interface VaultEntryMeta {
  entryId: string;
  category: 'WALLET_RAIL' | 'SMS_GATEWAY' | 'CUSTOM_ADAPTER' | 'WEBHOOK' | 'CERTIFICATE';
  label: string;
  updatedAt: string;
  rotatedCount: number;
  expiresAtIso?: string;
}

interface VaultStoredRecord extends VaultEntryMeta {
  secrets: Record<string, string>;
}

export interface CertExpiryReport {
  id: string;
  label: string;
  present: boolean;
  subject?: string;
  validFromIso?: string;
  validToIso?: string;
  daysRemaining: number | null;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'UNPARSED' | 'MISSING';
}

export interface DeviceSessionRecord {
  sessionId: string;
  uid: string;
  email: string;
  deviceLabel: string;
  browserFamily: string;
  osFamily: string;
  ipMasked: string;
  sessionVersion: number;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  lastActiveAtIso: string;
  createdAtIso: string;
}

export interface TotpEnrollment {
  uid: string;
  email: string;
  secretBase32: string;
  enabled: boolean;
  verifiedAtIso?: string;
  createdAtIso: string;
}

const secretVaultMemory = new Map<string, VaultStoredRecord>();
const totpVaultMemory = new Map<string, TotpEnrollment>();
const activeSessionsMemory = new Map<string, DeviceSessionRecord>();
const userSessionVersionMap = new Map<string, number>();

const authFailureBuckets = new Map<string, { failures: number; lockedUntilMs: number; lastAttemptMs: number }>();
const slidingRateBuckets = new Map<string, number[]>();

function resolveMasterVaultKey(): Buffer {
  const envKey = (process.env.RUKN_VAULT_MASTER_KEY || process.env.RUKN_HMAC_SECRET || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(`RUKN_VAULT:${envKey}`).digest();
  }
  try {
    if (fs.existsSync(SEAL_KEY_FILE)) {
      const hex = fs.readFileSync(SEAL_KEY_FILE, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return crypto.createHash('sha256').update(`RUKN_VAULT:${hex}`).digest();
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(SEAL_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
    return crypto.createHash('sha256').update(`RUKN_VAULT:${generated.toString('hex')}`).digest();
  } catch {
    return crypto.createHash('sha256').update(`RUKN_VAULT:EPHEMERAL:${process.pid}`).digest();
  }
}

export function encryptAesGcmJson(payload: unknown, keyOverride?: Buffer): string {
  const key = keyOverride || resolveMasterVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptAesGcmJson<T>(sealed: string, keyOverride?: Buffer): T {
  const parts = String(sealed || '').trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('صيغة البيانات المشفرة غير صالحة');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = keyOverride || resolveMasterVaultKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plain) as T;
}

function persistSecretVaultToDisk(): void {
  try {
    const bundle = {
      entries: Array.from(secretVaultMemory.values()),
      totp: Array.from(totpVaultMemory.values()),
    };
    const sealed = encryptAesGcmJson(bundle);
    fs.writeFileSync(VAULT_FILE_PATH, sealed, { mode: 0o600 });
  } catch {
    // Keep memory vault active if disk path is read-only
  }
}

function loadSecretVaultFromDisk(): void {
  try {
    if (!fs.existsSync(VAULT_FILE_PATH)) return;
    const raw = fs.readFileSync(VAULT_FILE_PATH, 'utf8').trim();
    if (!raw) return;
    const parsed = decryptAesGcmJson<{
      entries?: VaultStoredRecord[];
      totp?: TotpEnrollment[];
    }>(raw);
    for (const entry of parsed.entries || []) {
      if (entry && entry.entryId) secretVaultMemory.set(entry.entryId, entry);
    }
    for (const t of parsed.totp || []) {
      if (t && t.uid) totpVaultMemory.set(t.uid, t);
    }
  } catch {
    // Ignore stale/rotated sealed file cleanly
  }
}

loadSecretVaultFromDisk();

export function setVaultSecret(params: {
  entryId: string;
  category: VaultEntryMeta['category'];
  label: string;
  secrets: Record<string, string>;
  expiresAtIso?: string;
}): VaultEntryMeta {
  const existing = secretVaultMemory.get(params.entryId);
  const cleanSecrets: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.secrets)) {
    if (typeof v === 'string' && v.trim()) {
      cleanSecrets[k] = v.trim();
    }
  }
  const mergedSecrets = existing ? { ...existing.secrets, ...cleanSecrets } : cleanSecrets;
  const record: VaultStoredRecord = {
    entryId: params.entryId.slice(0, 128),
    category: params.category,
    label: params.label.slice(0, 140),
    updatedAt: new Date().toISOString(),
    rotatedCount: (existing?.rotatedCount || 0) + 1,
    expiresAtIso: params.expiresAtIso || existing?.expiresAtIso,
    secrets: mergedSecrets,
  };
  secretVaultMemory.set(record.entryId, record);
  persistSecretVaultToDisk();
  return {
    entryId: record.entryId,
    category: record.category,
    label: record.label,
    updatedAt: record.updatedAt,
    rotatedCount: record.rotatedCount,
    expiresAtIso: record.expiresAtIso,
  };
}

export function getVaultSecretValues(entryId: string): Record<string, string> | null {
  const rec = secretVaultMemory.get(entryId);
  return rec ? { ...rec.secrets } : null;
}

export function listVaultInventoryMetadata(): Array<
  VaultEntryMeta & { secretKeyNames: string[]; hasSecrets: boolean }
> {
  return Array.from(secretVaultMemory.values()).map((r) => ({
    entryId: r.entryId,
    category: r.category,
    label: r.label,
    updatedAt: r.updatedAt,
    rotatedCount: r.rotatedCount,
    expiresAtIso: r.expiresAtIso,
    secretKeyNames: Object.keys(r.secrets),
    hasSecrets: Object.keys(r.secrets).length > 0,
  }));
}

export function inspectCertificatePemExpiry(id: string, label: string, pem?: string): CertExpiryReport {
  const trimmed = String(pem || '').trim();
  if (!trimmed) {
    return { id, label, present: false, daysRemaining: null, status: 'MISSING' };
  }
  try {
    const x509 = new crypto.X509Certificate(trimmed);
    const validTo = new Date(x509.validTo);
    const validFrom = new Date(x509.validFrom);
    const daysRemaining = Math.floor((validTo.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    const status: CertExpiryReport['status'] =
      daysRemaining < 0 ? 'EXPIRED' : daysRemaining <= 30 ? 'EXPIRING_SOON' : 'VALID';
    return {
      id,
      label,
      present: true,
      subject: x509.subject.slice(0, 160),
      validFromIso: Number.isNaN(validFrom.getTime()) ? undefined : validFrom.toISOString(),
      validToIso: Number.isNaN(validTo.getTime()) ? undefined : validTo.toISOString(),
      daysRemaining,
      status,
    };
  } catch {
    return {
      id,
      label,
      present: true,
      daysRemaining: null,
      status: 'UNPARSED',
    };
  }
}

// ---------------------------------------------------------------------------
// Sliding-Window Rate Limiting & Brute-Force Protection
// ---------------------------------------------------------------------------
export function checkSlidingRateLimit(key: string, maxRequests: number, windowMs: number): {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
} {
  const now = Date.now();
  const prev = slidingRateBuckets.get(key) || [];
  const valid = prev.filter((ts) => now - ts < windowMs);
  if (valid.length >= maxRequests) {
    const oldest = valid[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    slidingRateBuckets.set(key, valid);
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  valid.push(now);
  slidingRateBuckets.set(key, valid);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - valid.length),
    retryAfterSec: 0,
  };
}

export function recordAuthFailure(subjectKey: string, maxFailures = 5, lockDurationMs = 15 * 60 * 1000): {
  locked: boolean;
  failures: number;
  lockedUntilMs: number;
} {
  const now = Date.now();
  const cur = authFailureBuckets.get(subjectKey);
  if (!cur || now - cur.lastAttemptMs > lockDurationMs) {
    const next = { failures: 1, lockedUntilMs: 0, lastAttemptMs: now };
    authFailureBuckets.set(subjectKey, next);
    return { locked: false, failures: 1, lockedUntilMs: 0 };
  }
  const failures = cur.failures + 1;
  const lockedUntilMs = failures >= maxFailures ? now + lockDurationMs : cur.lockedUntilMs;
  authFailureBuckets.set(subjectKey, { failures, lockedUntilMs, lastAttemptMs: now });
  return { locked: failures >= maxFailures, failures, lockedUntilMs };
}

export function clearAuthFailures(subjectKey: string): void {
  authFailureBuckets.delete(subjectKey);
}

export function isAuthSubjectLocked(subjectKey: string): { locked: boolean; retryAfterSec: number } {
  const cur = authFailureBuckets.get(subjectKey);
  if (!cur || !cur.lockedUntilMs) return { locked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (now >= cur.lockedUntilMs) {
    authFailureBuckets.delete(subjectKey);
    return { locked: false, retryAfterSec: 0 };
  }
  return { locked: true, retryAfterSec: Math.ceil((cur.lockedUntilMs - now) / 1000) };
}

export function getBruteForceSummary(): { activeLockouts: number; trackedFailureKeys: number } {
  const now = Date.now();
  let activeLockouts = 0;
  for (const val of authFailureBuckets.values()) {
    if (val.lockedUntilMs > now) activeLockouts += 1;
  }
  return { activeLockouts, trackedFailureKeys: authFailureBuckets.size };
}

// ---------------------------------------------------------------------------
// CSRF Origin Validation & XSS / Injection Sanitization
// ---------------------------------------------------------------------------
export function sanitizePlainText(input: unknown, maxLen = 240): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isSameOriginOrAllowedApiRequest(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader?: string | string[]
): boolean {
  if (!originHeader) return true; // Non-browser server/curl or same-origin navigation without Origin
  try {
    const originUrl = new URL(originHeader);
    const originHost = originUrl.host.toLowerCase();
    const originHostname = originUrl.hostname.toLowerCase();
    const candidates: string[] = [];
    if (hostHeader) candidates.push(hostHeader);
    if (typeof forwardedHostHeader === 'string' && forwardedHostHeader.trim()) {
      for (const part of forwardedHostHeader.split(',')) {
        if (part.trim()) candidates.push(part.trim());
      }
    } else if (Array.isArray(forwardedHostHeader)) {
      for (const item of forwardedHostHeader) {
        for (const part of String(item).split(',')) {
          if (part.trim()) candidates.push(part.trim());
        }
      }
    }
    if (candidates.length === 0) {
      return originHostname === 'localhost' || originHostname === '127.0.0.1';
    }
    return candidates.some((cand) => {
      const clean = cand.toLowerCase();
      const withoutPort = clean.split(':')[0];
      return originHostname === withoutPort || originHost === clean;
    });
  } catch {
    return false;
  }
}

export function maskIpAddress(rawIp: string | undefined): string {
  const ip = String(rawIp || '').replace(/^::ffff:/, '').trim();
  if (!ip) return '0.0.*.*';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  return `${ip.slice(0, 8)}:**`;
}

// ---------------------------------------------------------------------------
// RFC-6238 TOTP 2FA Engine for Admins (Zero External Library Dependencies)
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), stepSec = 30): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSec);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, candidateCode: string, windowSteps = 1): boolean {
  const clean = String(candidateCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Date.now();
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = computeTotpCode(secretBase32, now + delta * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) {
      return true;
    }
  }
  return false;
}

export function setupAdminTotp(uid: string, email: string): {
  secretBase32: string;
  otpAuthUri: string;
  enabled: boolean;
} {
  const existing = totpVaultMemory.get(uid);
  const secretBase32 = existing?.secretBase32 || generateBase32Secret(20);
  const rec: TotpEnrollment = existing || {
    uid,
    email,
    secretBase32,
    enabled: false,
    createdAtIso: new Date().toISOString(),
  };
  totpVaultMemory.set(uid, rec);
  persistSecretVaultToDisk();
  const issuer = encodeURIComponent('RUKN WALLET 2026');
  const label = encodeURIComponent(`RUKN:${email}`);
  return {
    secretBase32,
    otpAuthUri: `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuer}&digits=6&period=30`,
    enabled: rec.enabled,
  };
}

export function verifyAndEnableAdminTotp(uid: string, code: string): { ok: boolean; enabled: boolean } {
  const rec = totpVaultMemory.get(uid);
  if (!rec) return { ok: false, enabled: false };
  const ok = verifyTotpCode(rec.secretBase32, code, 1);
  if (ok) {
    rec.enabled = true;
    rec.verifiedAtIso = new Date().toISOString();
    totpVaultMemory.set(uid, rec);
    persistSecretVaultToDisk();
  }
  return { ok, enabled: rec.enabled };
}

export function getAdminTotpStatus(uid: string): { enrolled: boolean; enabled: boolean; verifiedAtIso?: string } {
  const rec = totpVaultMemory.get(uid);
  return {
    enrolled: Boolean(rec),
    enabled: Boolean(rec?.enabled),
    verifiedAtIso: rec?.verifiedAtIso,
  };
}

// ---------------------------------------------------------------------------
// Session & Device Management + "Sign Out All Devices"
// ---------------------------------------------------------------------------
export function registerOrRefreshSession(params: {
  sessionId: string;
  uid: string;
  email: string;
  userAgent: string;
  ipMasked: string;
}): DeviceSessionRecord {
  const ua = params.userAgent || '';
  const browserFamily = /Edg/i.test(ua)
    ? 'Edge'
    : /Chrome/i.test(ua)
    ? 'Chrome'
    : /Firefox/i.test(ua)
    ? 'Firefox'
    : /Safari/i.test(ua)
    ? 'Safari'
    : 'Web Client';
  const osFamily = /Windows/i.test(ua)
    ? 'Windows'
    : /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
    ? 'iOS'
    : /Mac OS/i.test(ua)
    ? 'macOS'
    : /Linux/i.test(ua)
    ? 'Linux'
    : 'Desktop';

  const currentVersion = userSessionVersionMap.get(params.uid) || 1;
  const existing = activeSessionsMemory.get(params.sessionId);
  const nowIso = new Date().toISOString();

  if (existing && existing.sessionVersion < currentVersion) {
    return existing; // remains REVOKED
  }

  const next: DeviceSessionRecord = {
    sessionId: params.sessionId,
    uid: params.uid,
    email: params.email,
    deviceLabel: `${browserFamily} · ${osFamily}`,
    browserFamily,
    osFamily,
    ipMasked: params.ipMasked,
    sessionVersion: currentVersion,
    status: 'ACTIVE',
    lastActiveAtIso: nowIso,
    createdAtIso: existing?.createdAtIso || nowIso,
  };
  activeSessionsMemory.set(params.sessionId, next);
  return next;
}

export function listUserDeviceSessions(uid: string): DeviceSessionRecord[] {
  return Array.from(activeSessionsMemory.values())
    .filter((s) => s.uid === uid)
    .sort((a, b) => b.lastActiveAtIso.localeCompare(a.lastActiveAtIso));
}

export function revokeAllDevicesForUser(uid: string): {
  newSessionVersion: number;
  revokedCount: number;
} {
  const nextVer = (userSessionVersionMap.get(uid) || 1) + 1;
  userSessionVersionMap.set(uid, nextVer);
  let revokedCount = 0;
  for (const [id, sess] of activeSessionsMemory.entries()) {
    if (sess.uid === uid && sess.status === 'ACTIVE') {
      activeSessionsMemory.set(id, { ...sess, status: 'REVOKED', lastActiveAtIso: new Date().toISOString() });
      revokedCount += 1;
    }
  }
  return { newSessionVersion: nextVer, revokedCount };
}

// ---------------------------------------------------------------------------
// Webhooks HMAC-SHA256 Signing, Verification & Safe Dispatch
// ---------------------------------------------------------------------------
export function signWebhookPayload(secret: string, timestampSec: number, rawBody: string): string {
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSec},v1=${mac}`;
}

export function verifyWebhookSignature(params: {
  secret: string;
  signatureHeader: string;
  rawBody: string;
  toleranceSec?: number;
}): { valid: boolean; reason?: string } {
  const tolerance = params.toleranceSec ?? 300;
  const parts = Object.fromEntries(
    String(params.signatureHeader || '')
      .split(',')
      .map((kv) => kv.trim().split('='))
      .filter(([k, v]) => k && v)
  );
  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isFinite(ts) || !sig) {
    return { valid: false, reason: 'صيغة ترويسة التوقيع X-Rukn-Signature غير صالحة' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > tolerance) {
    return { valid: false, reason: 'انتهت المهلة الزمنية للتوقيع (Replay Protection)' };
  }
  const expected = crypto
    .createHmac('sha256', params.secret)
    .update(`${ts}.${params.rawBody}`)
    .digest('hex');
  const bufA = Buffer.from(expected, 'hex');
  const bufB = Buffer.from(sig, 'hex');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { valid: false, reason: 'توقيع HMAC-SHA256 غير متطابق' };
  }
  return { valid: true };
}

export async function dispatchSignedWebhook(params: {
  webhookId: string;
  targetUrl: string;
  secret: string;
  event: string;
  payload: Record<string, unknown>;
}): Promise<{
  ok: boolean;
  httpStatus: number;
  latencyMs: number;
  signatureHeader: string;
  error?: string;
}> {
  const parsedUrl = assertValidExternalHttpsUrl(params.targetUrl);
  const timestampSec = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({
    event: params.event,
    webhookId: params.webhookId,
    timestamp: new Date(timestampSec * 1000).toISOString(),
    data: params.payload,
  });
  const signatureHeader = signWebhookPayload(params.secret, timestampSec, rawBody);

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Rukn-Event': params.event,
        'X-Rukn-Signature': signatureHeader,
      },
      body: rawBody,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - startedAt;
    return {
      ok: resp.ok,
      httpStatus: resp.status,
      latencyMs,
      signatureHeader,
      error: resp.ok ? undefined : `HTTP ${resp.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: Date.now() - startedAt,
      signatureHeader,
      error: err instanceof Error ? err.message : 'فشل الاتصال بنقطة Webhook',
    };
  }
}
