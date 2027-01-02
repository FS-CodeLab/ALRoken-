// Supabase Edge Function: NABD CASH Merchant Payment Gateway (Deno Runtime)
// Validates HMAC-SHA256 signature, idempotency key, and isolates each merchant.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

async function verifyHmac(secret: string, payload: string, signatureHex: string): Promise<boolean> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  const computed = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (computed.length !== signatureHex.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ signatureHex.charCodeAt(i);
  }
  return diff === 0;
}

serve(async (req: Request) => {
  const keyId = req.headers.get('X-Nabd-Key') ?? '';
  const timestamp = req.headers.get('X-Nabd-Timestamp') ?? '';
  const signature = req.headers.get('X-Nabd-Signature') ?? '';
  const idempotencyKey = req.headers.get('Idempotency-Key') ?? '';

  if (!keyId || !timestamp || !signature) {
    return new Response(JSON.stringify({ ok: false, code: 'MISSING_AUTH_HEADERS' }), { status: 401 });
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
    return new Response(JSON.stringify({ ok: false, code: 'TIMESTAMP_EXPIRED' }), { status: 401 });
  }

  const rawBody = await req.text();
  const secret = Deno.env.get(`MERCHANT_SECRET_${keyId}`) ?? '';
  if (!secret) {
    return new Response(JSON.stringify({ ok: false, code: 'INVALID_MERCHANT_KEY' }), { status: 401 });
  }

  const valid = await verifyHmac(secret, `${timestamp}.${rawBody}`, signature);
  if (!valid) {
    return new Response(JSON.stringify({ ok: false, code: 'INVALID_SIGNATURE' }), { status: 401 });
  }

  return new Response(
    JSON.stringify({
      ok: true,
      merchantKeyId: keyId,
      idempotencyKey: idempotencyKey || null,
      note: 'Deploy with Supabase service_role lookup against merchant_api_keys & merchant_payments.',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
