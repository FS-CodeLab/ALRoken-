import { assertValidExternalHttpsUrl } from './urlSecurity.ts';

interface MersalSessionEntry {
  accessToken: string;
  expiresAtMs: number;
  userLabel: string;
  connectedAtIso: string;
}

const MAX_SESSIONS = 500;
const sessionsByRuknUid = new Map<string, MersalSessionEntry>();

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [uid, entry] of sessionsByRuknUid.entries()) {
    if (entry.expiresAtMs <= now) {
      sessionsByRuknUid.delete(uid);
    }
  }
}

export function maskMersalUserLabel(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'حساب مِرسال';
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    return `${local.slice(0, 2)}***@${domain || ''}`;
  }
  if (clean.length <= 5) return '•••••';
  return `${clean.slice(0, 3)}••••${clean.slice(-2)}`;
}

export function setUserMersalSession(params: {
  ruknUserId: string;
  accessToken: string;
  expiresInSeconds?: number;
  userLabel: string;
}): { expiresAtIso: string; userMasked: string } {
  pruneExpiredSessions();
  if (!sessionsByRuknUid.has(params.ruknUserId) && sessionsByRuknUid.size >= MAX_SESSIONS) {
    const firstKey = sessionsByRuknUid.keys().next().value;
    if (firstKey) sessionsByRuknUid.delete(firstKey);
  }
  const ttlSec = Math.max(60, Math.min(86400, Number(params.expiresInSeconds) || 3600));
  const expiresAtMs = Date.now() + ttlSec * 1000;
  const userMasked = maskMersalUserLabel(params.userLabel);
  sessionsByRuknUid.set(params.ruknUserId, {
    accessToken: params.accessToken,
    expiresAtMs,
    userLabel: userMasked,
    connectedAtIso: new Date().toISOString(),
  });
  return {
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    userMasked,
  };
}

export function getUserMersalAccessToken(ruknUserId?: string): string | null {
  if (!ruknUserId) return null;
  const entry = sessionsByRuknUid.get(ruknUserId);
  if (!entry) return null;
  if (entry.expiresAtMs <= Date.now()) {
    sessionsByRuknUid.delete(ruknUserId);
    return null;
  }
  return entry.accessToken;
}

export function getUserMersalSessionStatus(ruknUserId: string): {
  connected: boolean;
  userMasked?: string;
  expiresAtIso?: string;
  connectedAtIso?: string;
} {
  const entry = sessionsByRuknUid.get(ruknUserId);
  if (!entry) return { connected: false };
  if (entry.expiresAtMs <= Date.now()) {
    sessionsByRuknUid.delete(ruknUserId);
    return { connected: false };
  }
  return {
    connected: true,
    userMasked: entry.userLabel,
    expiresAtIso: new Date(entry.expiresAtMs).toISOString(),
    connectedAtIso: entry.connectedAtIso,
  };
}

export function clearUserMersalSession(ruknUserId: string): boolean {
  return sessionsByRuknUid.delete(ruknUserId);
}

export async function signInMersalWithPassword(params: {
  baseUrl: string;
  publishableKey: string;
  email?: string;
  phone?: string;
  password: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; expiresIn: number; userLabel: string }> {
  const cleanBase = params.baseUrl.trim().replace(/\/+$/, '');
  assertValidExternalHttpsUrl(cleanBase);
  if (!params.publishableKey.trim()) {
    throw new Error('مفتاح Publishable Key غير مهيأ على الخادم (API_KEY في خزينة الأسرار).');
  }
  if (!params.password) {
    throw new Error('كلمة المرور مطلوبة لتسجيل الدخول إلى جلسة مِرسال.');
  }

  const body: Record<string, string> = { password: params.password };
  let label = '';
  if (params.email?.trim()) {
    body.email = params.email.trim();
    label = body.email;
  } else if (params.phone?.trim()) {
    body.phone = params.phone.trim();
    label = body.phone;
  } else {
    throw new Error('يرجى إدخال البريد الإلكتروني أو رقم الهاتف الخاص بحساب مِرسال.');
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchFn(`${cleanBase}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: params.publishableKey.trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = {};
      }
    }
    if (!res.ok || typeof data.access_token !== 'string' || !data.access_token) {
      const msg =
        (typeof data.error_description === 'string' && data.error_description) ||
        (typeof data.msg === 'string' && data.msg) ||
        `فشل تسجيل الدخول لدى مِرسال (HTTP ${res.status})`;
      throw new Error(msg);
    }
    const userObj = data.user && typeof data.user === 'object' ? (data.user as Record<string, unknown>) : {};
    const resolvedLabel =
      (typeof userObj.email === 'string' && userObj.email) ||
      (typeof userObj.phone === 'string' && userObj.phone) ||
      label;

    return {
      accessToken: data.access_token,
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 3600,
      userLabel: resolvedLabel,
    };
  } finally {
    clearTimeout(timer);
  }
}
