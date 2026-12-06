export interface TweetSmsConfig {
  apiKey: string;
  sender?: string;
  baseUrl?: string;
}

export interface TweetSmsSenderItem {
  id: string;
  text: string;
  status: 'Active' | 'UnActive' | string;
  default: 'true' | 'false' | boolean | string;
}

export interface TweetSmsSendResult {
  status: 'success' | 'error';
  code: number;
  msg: string;
  cost?: number;
  messages_count?: number;
  error_nums?: number;
  remained_balance?: number;
  message_id?: number | string;
  resolvedSender?: string;
}

export interface TweetSmsUserCheckResult {
  status: 'success' | 'error';
  code: number;
  msg: string;
  name?: string;
  email?: string;
  mobile?: string;
  balance?: number;
}

export interface TweetSmsMessageDetailItem {
  number: string;
  message?: string;
  status: string;
  status_code: string;
  dlr_status: string;
  dlr_time: string | null;
}

export interface TweetSmsArchiveItem {
  msg_id: string;
  sender: string;
  cost: string;
  msg_length: string;
  msg_count: string;
  text: string;
  time: string;
  number: string;
  numbers_count: number;
  status: string | null;
  status_code: string | null;
  dlr_status: string | null;
  dlr_time: string | null;
}

const ALLOWED_TWEETSMS_HOSTS = new Set(['tweetsms.ps', 'www.tweetsms.ps', 'dev.tweetsms.ps']);

export const DEFAULT_TWEETSMS_BASE_URL = 'https://tweetsms.ps/api.php';

export function normalizeTweetSmsBaseUrl(rawUrl?: string): string {
  const candidate = (rawUrl || DEFAULT_TWEETSMS_BASE_URL).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('رابط بوابة TweetSMS غير صالح');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('يجب استخدام بروتوكول HTTPS الآمن للاتصال ببوابة TweetSMS');
  }
  if (!ALLOWED_TWEETSMS_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('النطاق المسموح لبوابة TweetSMS هو tweetsms.ps أو dev.tweetsms.ps فقط');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const basePath = cleanPath.endsWith('/api.php') ? cleanPath : '/api.php';
  return `${parsed.origin}${basePath}`;
}

export function formatTweetSmsPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '');
  if (!digits || digits.length < 9 || digits.length > 15) {
    throw new Error('رقم الجوال غير صالح للإرسال الدولي عبر TweetSMS');
  }
  if (digits.startsWith('05') && digits.length === 10) {
    return `970${digits.slice(1)}`;
  }
  return digits;
}

export function translateTweetSmsError(code: number, apiMsg?: string): string {
  switch (code) {
    case 999:
      return apiMsg || 'تم الإرسال بنجاح';
    case -100:
      return 'معاملات مفقودة أو صيغة الطلب غير مطابقة لـ JSON API (-100)';
    case -110:
      return 'مفتاح TweetSMS API Key غير صحيح (-110). تنبيه: 5 محاولات خاطئة تحظر الحساب 15 دقيقة.';
    case -111:
      return 'حساب TweetSMS غير مفعّل (-111)';
    case -112:
      return 'حساب TweetSMS محظور (-112)';
    case -113:
      return apiMsg || 'اسم المرسل مضاف مسبقاً (-113)';
    case -114:
      return apiMsg || 'الإرسال متوقف أو اسم المرسل غير مستوفٍ للشروط (-114)';
    case -115:
      return 'اسم المرسل (Sender Name) غير صالح أو غير مفعّل Active على حسابك (-115)';
    case -116:
      return 'اسم المرسل غير موجود في حسابك (-116)';
    case -117:
      return 'اسم المرسل غير مفعّل (بانتظار الموافقة) (-117)';
    case -118:
      return 'اسم المرسل مرفوض (-118)';
    case -120:
      return 'لا يوجد أرقام جوال صالحة للإرسال (-120)';
    case -124:
      return 'رصيد الرسائل في حساب TweetSMS غير كافٍ (-124)';
    case -126:
      return 'توجد عملية إرسال أخرى جارية حالياً (-126)، أعد المحاولة بعد لحظات';
    case -133:
    case -134:
      return `تم حظر الاتصال مؤقتاً من المزود بعد محاولات فاشلة متكررة (${code})`;
    default:
      return apiMsg ? `${apiMsg} (كود ${code})` : `خطأ من بوابة TweetSMS (كود ${code})`;
  }
}

async function postTweetSmsOffice<T extends { status?: string; code?: number; msg?: string }>(
  baseUrl: string,
  route: string,
  body: Record<string, unknown>
): Promise<T> {
  const cleanBase = normalizeTweetSmsBaseUrl(baseUrl);
  const cleanRoute = route.replace(/^\/+/, '');
  const endpoint = `${cleanBase}/office/${cleanRoute}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: T;
    try {
      parsed = JSON.parse(text) as T;
    } catch {
      throw new Error(`استجابة غير صالحة من خادم TweetSMS (HTTP ${response.status})`);
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('انتهت مهلة الاتصال ببوابة TweetSMS (12 ثانية)');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkTweetSmsAccount(config: TweetSmsConfig): Promise<TweetSmsUserCheckResult> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error('مفتاح TweetSMS API Key مطلوب');
  const res = await postTweetSmsOffice<TweetSmsUserCheckResult>(
    config.baseUrl || DEFAULT_TWEETSMS_BASE_URL,
    'chk_user',
    { api_key: apiKey }
  );
  if (Number(res.code) !== 999) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }
  return res;
}

export async function listTweetSmsSenders(config: TweetSmsConfig): Promise<TweetSmsSenderItem[]> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error('مفتاح TweetSMS API Key مطلوب');
  const res = await postTweetSmsOffice<{
    status: string;
    code: number;
    msg?: string;
    senders?: TweetSmsSenderItem[];
  }>(config.baseUrl || DEFAULT_TWEETSMS_BASE_URL, 'usersender', { api_key: apiKey });

  if (Number(res.code) !== 999 && Number(res.code) !== -117) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }
  return Array.isArray(res.senders) ? res.senders : [];
}

export async function resolveActiveTweetSmsSender(config: TweetSmsConfig): Promise<string> {
  if (config.sender && config.sender.trim()) {
    return config.sender.trim();
  }
  const senders = await listTweetSmsSenders(config);
  const activeSenders = senders.filter((s) => String(s.status).toLowerCase() === 'active');
  const preferred =
    activeSenders.find((s) => String(s.default).toLowerCase() === 'true') || activeSenders[0];
  if (!preferred?.text) {
    throw new Error(
      'لا يوجد اسم مرسل مفعّل (Active) في حساب TweetSMS الخاص بك. يرجى تفعيل أو اختيار اسم مرسل أولاً.'
    );
  }
  return preferred.text;
}

export async function requestTweetSmsSender(
  config: TweetSmsConfig,
  sendertext: string
): Promise<{ status: string; code: number; msg: string }> {
  const apiKey = config.apiKey.trim();
  const cleanSender = sendertext.trim();
  if (!apiKey || !cleanSender) {
    throw new Error('مفتاح API واسم المرسل المطلوب كلاهما إلزامي');
  }
  const res = await postTweetSmsOffice<{ status: string; code: number; msg: string }>(
    config.baseUrl || DEFAULT_TWEETSMS_BASE_URL,
    'newsender',
    { api_key: apiKey, sendertext: cleanSender }
  );
  if (Number(res.code) !== 999) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }
  return res;
}

export async function sendTweetSmsMessage(
  config: TweetSmsConfig,
  params: { toPhoneE164: string; message: string; senderOverride?: string }
): Promise<TweetSmsSendResult> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error('بوابة TweetSMS غير مهيأة بمفتاح API Key');
  }
  const to = formatTweetSmsPhone(params.toPhoneE164);
  const message = params.message.trim();
  if (!message) {
    throw new Error('نص رسالة SMS فارغ');
  }
  const sender = params.senderOverride?.trim() || (await resolveActiveTweetSmsSender(config));

  const res = await postTweetSmsOffice<TweetSmsSendResult>(
    config.baseUrl || DEFAULT_TWEETSMS_BASE_URL,
    'sendsms',
    {
      api_key: apiKey,
      sender,
      message,
      to,
    }
  );

  if (Number(res.code) !== 999) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }

  return {
    ...res,
    resolvedSender: sender,
  };
}

export async function getTweetSmsMessageDetails(
  config: TweetSmsConfig,
  messageId: string | number
): Promise<TweetSmsMessageDetailItem[]> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error('مفتاح TweetSMS API Key غير مضبوط');
  const numericId = Number(messageId);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('معرّف الرسالة (message_id) غير صالح');
  }
  const res = await postTweetSmsOffice<{
    status: string;
    code: number;
    msg?: string;
    messages?: TweetSmsMessageDetailItem[];
  }>(config.baseUrl || DEFAULT_TWEETSMS_BASE_URL, 'messagedetails', {
    api_key: apiKey,
    message_id: numericId,
  });

  if (Number(res.code) !== 999) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }
  return Array.isArray(res.messages) ? res.messages : [];
}

export async function getTweetSmsArchive(
  config: TweetSmsConfig,
  options?: { displayLength?: number; displayStart?: number }
): Promise<{ archive: TweetSmsArchiveItem[]; totalRecords: string }> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error('مفتاح TweetSMS API Key غير مضبوط');
  const res = await postTweetSmsOffice<{
    status: string;
    code: number;
    msg?: string;
    archive?: TweetSmsArchiveItem[];
    TotalRecords?: string;
  }>(config.baseUrl || DEFAULT_TWEETSMS_BASE_URL, 'get_archive', {
    api_key: apiKey,
    DisplayLength: Math.min(Math.max(Number(options?.displayLength || 20), 1), 100),
    DisplayStart: Math.max(Number(options?.displayStart || 0), 0),
  });

  if (Number(res.code) !== 999) {
    throw new Error(translateTweetSmsError(Number(res.code), res.msg));
  }
  return {
    archive: Array.isArray(res.archive) ? res.archive : [],
    totalRecords: String(res.TotalRecords || '0'),
  };
}
