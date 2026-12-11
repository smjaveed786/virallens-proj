import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env.js";
import { AppError } from "../utils/appError.js";

let adminClient: SupabaseClient | null = null;

function requireSupabaseUrl(): string {
  if (!env.SUPABASE_URL) {
    throw new AppError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "SUPABASE_URL is not configured on the server",
    );
  }
  return env.SUPABASE_URL;
}

/**
 * Returns a server-only Supabase admin client using the secret/service-role key.
 * Never expose this client or its key to browser code.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (adminClient) {
    return adminClient;
  }

  const url = requireSupabaseUrl();
  if (!env.supabaseSecretKey) {
    throw new AppError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is not configured on the server",
    );
  }

  adminClient = createClient(url, env.supabaseSecretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return adminClient;
}

/**
 * Creates a request-scoped Supabase client using the publishable/anon key and
 * the caller's verified JWT so database queries execute under PostgreSQL RLS.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  const url = requireSupabaseUrl();
  if (!env.supabasePublishableKey) {
    throw new AppError(
      503,
      "SUPABASE_NOT_CONFIGURED",
      "SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is not configured on the server",
    );
  }

  return createClient(url, env.supabasePublishableKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
