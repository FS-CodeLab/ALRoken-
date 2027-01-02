import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { getAuthHeaders } from './firebase';

export interface RealtimeNotificationEvent {
  id: string;
  userId: string;
  titleAr: string;
  bodyAr: string;
  kind: string;
  isRead?: boolean;
  createdAt: string;
  source: 'SUPABASE_REALTIME' | 'EXPRESS_SSE';
}

const SUPABASE_URL =
  typeof import.meta !== 'undefined'
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_URL
    : undefined;
const SUPABASE_ANON_KEY =
  typeof import.meta !== 'undefined'
    ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_ANON_KEY
    : undefined;

let cachedSupabase: SupabaseClient | null = null;

export function getSupabaseRealtimeClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  if (!cachedSupabase) {
    cachedSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedSupabase;
}

export function isSupabaseRealtimeConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

/**
 * Subscribes to real-time citizen notifications:
 * 1) Uses Supabase Realtime `postgres_changes` on `nabd_notifications` when env keys are configured.
 * 2) Always listens to the live Express SSE endpoint (`/api/nabd/v2/notifications/stream`) via
 *    authenticated fetch ReadableStream (no JWT passed in URL query strings).
 */
export function subscribeToNabdNotifications(
  userId: string,
  onNotification: (event: RealtimeNotificationEvent) => void,
  onStatus?: (mode: 'SUPABASE_REALTIME' | 'EXPRESS_SSE' | 'RECONNECTING') => void
): () => void {
  let cancelled = false;
  let abortCtrl: AbortController | null = null;
  let reconnectTimer: number | null = null;
  let sbChannel: RealtimeChannel | null = null;

  // 1) Supabase Realtime Channel (activates automatically when project keys are linked)
  const sb = getSupabaseRealtimeClient();
  if (sb && userId) {
    try {
      sbChannel = sb
        .channel(`nabd-notifications-${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'nabd_notifications',
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            const row = payload.new as Record<string, unknown>;
            onNotification({
              id: String(row.id || `sb-${Date.now()}`),
              userId: String(row.user_id || userId),
              titleAr: String(row.title_ar || 'إشعار نبض كاش'),
              bodyAr: String(row.body_ar || ''),
              kind: String(row.kind || 'INFO'),
              isRead: Boolean(row.is_read),
              createdAt: String(row.created_at || new Date().toISOString()),
              source: 'SUPABASE_REALTIME',
            });
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            onStatus?.('SUPABASE_REALTIME');
          }
        });
    } catch {
      // Fallback smoothly to Express SSE below
    }
  }

  // 2) Live Express SSE Stream (authenticated header, auto-reconnect)
  const connectSse = async () => {
    if (cancelled) return;
    abortCtrl = new AbortController();
    try {
      const headers = await getAuthHeaders();
      if (cancelled) return;
      const res = await fetch('/api/nabd/v2/notifications/stream', {
        method: 'GET',
        headers: { ...headers, Accept: 'text/event-stream' },
        signal: abortCtrl.signal,
      });
      if (!res.ok || !res.body) {
        onStatus?.('RECONNECTING');
        scheduleReconnect();
        return;
      }
      if (!sbChannel) onStatus?.('EXPRESS_SSE');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!cancelled) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const dataLine = chunk
            .split('\n')
            .find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          const jsonStr = dataLine.replace(/^data:\s*/, '').trim();
          if (!jsonStr) continue;
          try {
            const parsed = JSON.parse(jsonStr) as {
              type?: string;
              notification?: Omit<RealtimeNotificationEvent, 'source'>;
            };
            if (parsed.type === 'NOTIFICATION' && parsed.notification) {
              onNotification({
                ...parsed.notification,
                source: 'EXPRESS_SSE',
              });
            }
          } catch {
            // Skip malformed heartbeat frame
          }
        }
      }
    } catch {
      if (!cancelled) {
        onStatus?.('RECONNECTING');
        scheduleReconnect();
      }
    }
  };

  const scheduleReconnect = () => {
    if (cancelled || reconnectTimer !== null) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connectSse();
    }, 6000);
  };

  void connectSse();

  return () => {
    cancelled = true;
    abortCtrl?.abort();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
    if (sbChannel && sb) {
      void sb.removeChannel(sbChannel);
    }
  };
}
