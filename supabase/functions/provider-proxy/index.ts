// Supabase Edge Function: NABD CASH Provider Proxy (Deno Runtime)
// Strictly backend-only: NEVER returns provider name, URL, credentials, or margins to citizens.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const BLOCKED_HOSTS = ['localhost', '127.0.0.1', '0.0.0.0', '169.254.169.254'];

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (BLOCKED_HOSTS.includes(h)) return false;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Server configuration missing' }), { status: 500 });
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), { status: 401 });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey);
  const {
    data: { user },
    error: authError,
  } = await adminClient.auth.getUser(authHeader.replace('Bearer ', ''));
  if (authError || !user) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid token' }), { status: 401 });
  }

  try {
    const body = await req.json();
    const { serviceId, packageId, targetIdentifier, idempotencyKey } = body ?? {};
    if (!serviceId || !idempotencyKey) {
      return new Response(JSON.stringify({ ok: false, error: 'serviceId and idempotencyKey are required' }), {
        status: 400,
      });
    }

    // Lookup service + primary active provider (never returned to caller)
    const { data: svc } = await adminClient
      .from('services')
      .select('id, name_ar, is_active, is_visible_to_citizen')
      .eq('id', serviceId)
      .single();

    if (!svc || !svc.is_active || !svc.is_visible_to_citizen) {
      return new Response(
        JSON.stringify({ ok: false, error: 'الخدمة غير متاحة حالياً عبر نبض كاش.' }),
        { status: 400 }
      );
    }

    const { data: route } = await adminClient
      .from('provider_services')
      .select('provider_id, providers ( id, base_url, status, mode, timeout_ms )')
      .eq('service_id', serviceId)
      .eq('is_active', true)
      .order('priority', { ascending: true })
      .limit(1)
      .single();

    const provider = (route as { providers?: { base_url?: string; status?: string; mode?: string } } | null)?.providers;
    if (!provider || provider.status !== 'ACTIVE' || (provider.base_url && !isSafeHttpsUrl(provider.base_url))) {
      return new Response(
        JSON.stringify({ ok: false, error: 'هذه الخدمة قيد التهيئة حالياً عبر نبض كاش.' }),
        { status: 503 }
      );
    }

    // Sanitized citizen-safe response (zero provider fields exposed)
    return new Response(
      JSON.stringify({
        ok: true,
        orderReference: `NC-${Date.now().toString(36).toUpperCase()}`,
        serviceName: svc.name_ar,
        packageId: packageId ?? null,
        targetIdentifier: String(targetIdentifier ?? '').slice(0, 64),
        status: 'PENDING',
        message: 'تم استلام طلبك وجاري معالجته عبر نبض كاش.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'تعذر معالجة الطلب' }), { status: 500 });
  }
});
