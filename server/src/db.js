import { createClient } from '@supabase/supabase-js';
import { getConfig } from './config.js';

let client;
/** Supabase service-role client (server only; bypasses RLS). */
export function db() {
  if (!client) {
    const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = getConfig();
    client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}
