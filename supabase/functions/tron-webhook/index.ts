// Supabase Edge Function template: tron-webhook
// Verifies HMAC signature & checks TronGrid independently before crediting any deposit.
// Deploy secrets via `supabase secrets set TRON_WEBHOOK_SECRET=... TRON_PRO_API_KEY=...`

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const secret = Deno.env.get('TRON_WEBHOOK_SECRET') || '';
  if (!secret) {
    return new Response(JSON.stringify({ ok: false, error: 'TRON_WEBHOOK_SECRET not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawBody = await req.text();
  const sigHeader = (req.headers.get('x-tron-signature') || '').trim();
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const macBuf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expected = Array.from(new Uint8Array(macBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (expected.length !== sigHeader.length || expected !== sigHeader.toLowerCase()) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid HMAC signature' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const payload = JSON.parse(rawBody || '{}') as { txId?: string; network?: string };
  if (!payload.txId || !/^[a-fA-F0-9]{64}$/.test(payload.txId)) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid txId' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const network = payload.network === 'mainnet' ? 'mainnet' : 'nile';
  const rpcUrl = network === 'mainnet' ? 'https://api.trongrid.io' : 'https://nile.trongrid.io';
  const apiKey = Deno.env.get(network === 'mainnet' ? 'TRON_PRO_API_KEY' : 'TRON_NILE_API_KEY') || '';

  // Independent on-chain verification (never trust webhook payload alone!)
  const verifyRes = await fetch(`${rpcUrl}/wallet/gettransactioninfobyid`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { 'TRON-PRO-API-KEY': apiKey } : {}),
    },
    body: JSON.stringify({ value: payload.txId }),
  });

  if (!verifyRes.ok) {
    return new Response(JSON.stringify({ ok: false, error: `TronGrid HTTP ${verifyRes.status}` }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const txInfo = await verifyRes.json();
  return new Response(
    JSON.stringify({
      ok: true,
      network,
      txId: payload.txId,
      receiptStatus: txInfo?.receipt?.result || 'PENDING',
      blockNumber: txInfo?.blockNumber || null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
