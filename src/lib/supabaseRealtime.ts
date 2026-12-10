import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import type { UserRole } from '../types/shop';
import {
  createRealtimeSyncBatcher,
  getRealtimeTablesForRole,
  resolveRealtimeSyncDomains,
  type RealtimeOrderRowPatchInput,
  type RealtimeSyncDomain,
} from '../utils/realtimeLogic';
import { getSupabaseClient } from './supabaseClient';

export interface SubscribeRealtimeOptions {
  userRole: UserRole;
  onDomainsChanged: (domains: Set<RealtimeSyncDomain>) => void;
  onOrderRealtimePatch?: (patch: RealtimeOrderRowPatchInput) => void;
  onReconnectSync?: () => void;
  debounceMs?: number;
}

export function subscribeToLoggedInRealtimeChanges(
  options: SubscribeRealtimeOptions,
): () => void {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return () => {};
  }

  const tables = getRealtimeTablesForRole(options.userRole);
  if (tables.length === 0) {
    return () => {};
  }

  const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
  const batcher = createRealtimeSyncBatcher(
    options.onDomainsChanged,
    options.debounceMs ?? 450,
  );

  let isDisposed = false;
  let hadChannelDisconnect = false;

  const channelName = `logged-in-sync-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let channel = supabase.channel(channelName);

  for (const table of tables) {
    channel = channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
      },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        if (isDisposed) return;

        if (table === 'orders' && options.onOrderRealtimePatch) {
          if (
            payload.eventType === 'INSERT' ||
            payload.eventType === 'UPDATE' ||
            payload.eventType === 'DELETE'
          ) {
            options.onOrderRealtimePatch({
              eventType: payload.eventType,
              newRow:
                payload.new && typeof payload.new === 'object'
                  ? (payload.new as Record<string, unknown>)
                  : null,
              oldRow:
                payload.old && typeof payload.old === 'object'
                  ? (payload.old as Record<string, unknown>)
                  : null,
            });
          }
        }

        const domains = resolveRealtimeSyncDomains(table, options.userRole);
        batcher.schedule(domains);
      },
    );
  }

  channel.subscribe((status) => {
    if (isDisposed) return;
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      hadChannelDisconnect = true;
      return;
    }
    if (status === 'SUBSCRIBED' && hadChannelDisconnect) {
      hadChannelDisconnect = false;
      options.onReconnectSync?.();
    }
  });

  return () => {
    isDisposed = true;
    batcher.cancel();
    void supabase.removeChannel(channel);
  };
}
