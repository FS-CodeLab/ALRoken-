// Supabase Edge Function webhook skeleton.
// A provider-specific HMAC / asymmetric signature verifier MUST be configured
// from the provider's official documentation before events are accepted.

declare const Deno: {
  serve: (handler: (req: Request) => Promise<Response> | Response) => void;
};

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const url = new URL(req.url);
  const providerCode = (url.searchParams.get('provider') || '').trim().toUpperCase();

  if (!providerCode) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing provider parameter' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Never trust or parse webhook event payloads before cryptographic signature verification.
  // Never settle ledger entries from an unverified webhook.
  return new Response(
    JSON.stringify({
      ok: false,
      provider: providerCode,
      status: 'WEBHOOK_VERIFIER_NOT_CONFIGURED',
      message: `Webhook verifier is not configured for provider: ${providerCode}`,
    }),
    {
      status: 501,
      headers: { 'Content-Type': 'application/json' },
    }
  );
});
