/**
 * Safe JSON response parser & structured HTTP error diagnostics
 * for frontend fetch('/api/...') calls.
 * Prevents raw V8 SyntaxError: Unexpected token '<', "<html><hea"... is not valid JSON
 * when a reverse proxy, gateway, or server fallback returns an HTML or non-JSON response,
 * while preserving HTTP status codes, endpoints, and exact received messages for logging.
 */

export interface ApiHttpErrorDetails {
  status: number;
  statusText?: string;
  endpoint?: string;
  contentType?: string;
  errorCode?: string;
  errorCategory?: string;
  missingFields?: string[];
  latencyMs?: number;
  rawSnippet?: string;
  serverPayload?: Record<string, unknown>;
  timestampIso: string;
}

export class ApiHttpError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly endpoint: string;
  readonly contentType: string;
  readonly errorCode?: string;
  readonly errorCategory?: string;
  readonly missingFields?: string[];
  readonly latencyMs?: number;
  readonly rawSnippet?: string;
  readonly serverPayload?: Record<string, unknown>;
  readonly timestampIso: string;

  constructor(message: string, details: ApiHttpErrorDetails) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = details.status;
    this.statusText = details.statusText || '';
    this.endpoint = details.endpoint || '';
    this.contentType = details.contentType || '';
    this.errorCode = details.errorCode;
    this.errorCategory = details.errorCategory;
    this.missingFields = details.missingFields;
    this.latencyMs = details.latencyMs;
    this.rawSnippet = details.rawSnippet;
    this.serverPayload = details.serverPayload;
    this.timestampIso = details.timestampIso;
  }
}

export interface ExtractedExternalApiError {
  httpStatus: number;
  endpoint: string;
  receivedMessage: string;
  errorCode?: string;
  errorCategory?: string;
  missingFields?: string[];
  latencyMs?: number;
  rawSnippet?: string;
  timestampIso: string;
}

export function sanitizeResponseSnippet(raw: string, maxLen = 220): string {
  const collapsed = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/(bearer\s+)[a-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .trim();
  if (!collapsed) return '';
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen)}…` : collapsed;
}

export function createApiHttpErrorFromPayload(
  res: Response,
  payload: Record<string, unknown> | null | undefined,
  fallbackError: string,
  endpoint?: string
): ApiHttpError {
  const msg =
    typeof payload?.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : `${fallbackError} (HTTP ${res.status})`;
  const missingFields = Array.isArray(payload?.missingFields)
    ? payload.missingFields.map((x) => String(x)).filter(Boolean)
    : undefined;
  const latencyVal = Number(payload?.latencyMs);

  return new ApiHttpError(msg, {
    status: res.status,
    statusText: res.statusText || '',
    endpoint: endpoint || res.url || '',
    contentType: (res.headers.get('content-type') || '').toLowerCase(),
    errorCode: typeof payload?.errorCode === 'string' ? payload.errorCode : undefined,
    errorCategory: typeof payload?.errorCategory === 'string' ? payload.errorCategory : undefined,
    missingFields: missingFields && missingFields.length > 0 ? missingFields : undefined,
    latencyMs: Number.isFinite(latencyVal) && latencyVal >= 0 ? Math.trunc(latencyVal) : undefined,
    serverPayload: payload && typeof payload === 'object' ? payload : undefined,
    timestampIso: new Date().toISOString(),
  });
}

export function extractExternalApiErrorDetails(
  err: unknown,
  fallbackEndpoint = ''
): ExtractedExternalApiError {
  const nowIso = new Date().toISOString();
  if (err instanceof ApiHttpError) {
    return {
      httpStatus: err.status,
      endpoint: err.endpoint || fallbackEndpoint,
      receivedMessage: err.message,
      errorCode: err.errorCode,
      errorCategory: err.errorCategory,
      missingFields: err.missingFields,
      latencyMs: err.latencyMs,
      rawSnippet: err.rawSnippet,
      timestampIso: err.timestampIso || nowIso,
    };
  }
  if (err instanceof Error) {
    const statusMatch = err.message.match(/\bHTTP\s+(\d{3})\b/i);
    const parsedStatus = statusMatch ? Number(statusMatch[1]) : 0;
    return {
      httpStatus: Number.isFinite(parsedStatus) ? parsedStatus : 0,
      endpoint: fallbackEndpoint,
      receivedMessage: err.message || 'خطأ غير متوقع أثناء الاتصال بالخادم',
      errorCode: err.name === 'TypeError' ? 'NETWORK_FETCH_FAILED' : undefined,
      timestampIso: nowIso,
    };
  }
  return {
    httpStatus: 0,
    endpoint: fallbackEndpoint,
    receivedMessage: typeof err === 'string' && err.trim() ? err.trim() : 'تعذر إتمام الطلب عبر الخادم',
    timestampIso: nowIso,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function parseApiJson<T = any>(
  res: Response,
  fallbackError = 'تعذر قراءة استجابة الخادم',
  endpoint?: string
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const resolvedEndpoint = endpoint || res.url || '';
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<(?:!doctype\s+html|html|head|body)/i.test(trimmed) ||
    trimmed.startsWith('<');

  if (looksLikeHtml) {
    throw new ApiHttpError(
      `الخادم أعاد صفحة HTML بدلاً من بيانات JSON (HTTP ${res.status}). يرجى التأكد من عمل خدمة الخادم ثم إعادة المحاولة.`,
      {
        status: res.status,
        statusText: res.statusText,
        endpoint: resolvedEndpoint,
        contentType,
        errorCode: 'NON_JSON_HTML_RESPONSE',
        rawSnippet: sanitizeResponseSnippet(trimmed),
        timestampIso: new Date().toISOString(),
      }
    );
  }

  if (!trimmed) {
    if (!res.ok) {
      throw new ApiHttpError(`${fallbackError} (HTTP ${res.status})`, {
        status: res.status,
        statusText: res.statusText,
        endpoint: resolvedEndpoint,
        contentType,
        errorCode: 'EMPTY_ERROR_BODY',
        timestampIso: new Date().toISOString(),
      });
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new ApiHttpError(
      res.ok
        ? `استجابة الخادم ليست بصيغة JSON صالحة (HTTP ${res.status})`
        : `${fallbackError} (HTTP ${res.status})`,
      {
        status: res.status,
        statusText: res.statusText,
        endpoint: resolvedEndpoint,
        contentType,
        errorCode: 'INVALID_JSON_RESPONSE',
        rawSnippet: sanitizeResponseSnippet(trimmed),
        timestampIso: new Date().toISOString(),
      }
    );
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function parseOptionalApiJson<T = any>(
  res: Response
): Promise<T | null> {
  if (!res.ok) return null;
  try {
    return await parseApiJson<T>(res);
  } catch {
    return null;
  }
}
