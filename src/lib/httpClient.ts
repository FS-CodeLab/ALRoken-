/**
 * Safe JSON response parser for frontend fetch('/api/...') calls.
 * Prevents raw V8 SyntaxError: Unexpected token '<', "<html><hea"... is not valid JSON
 * when a reverse proxy, gateway, or server fallback returns an HTML document.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function parseApiJson<T = any>(
  res: Response,
  fallbackError = 'تعذر قراءة استجابة الخادم'
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<(?:!doctype\s+html|html|head|body)/i.test(trimmed) ||
    trimmed.startsWith('<');

  if (looksLikeHtml) {
    throw new Error(
      `الخادم أعاد صفحة HTML بدلاً من بيانات JSON (HTTP ${res.status}). يرجى التأكد من عمل خدمة الخادم ثم إعادة المحاولة.`
    );
  }

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      res.ok
        ? 'استجابة الخادم ليست بصيغة JSON صالحة'
        : `${fallbackError} (HTTP ${res.status})`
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
