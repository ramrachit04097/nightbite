import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseInstance: SupabaseClient | null = null;
let configuredFlag = false;
let configError: string | null = null;
let initPromise: Promise<{ configured: boolean; error: string | null }> | null = null;

function createProxiedClient(anonKey: string): SupabaseClient {
  const proxyUrl = `${window.location.origin}/sb`;
  return createClient(proxyUrl, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export function resetSupabaseInit() {
  initPromise = null;
  supabaseInstance = null;
  configuredFlag = false;
  configError = null;
}

export async function initSupabase(): Promise<{
  configured: boolean;
  error: string | null;
}> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    // 1. Check local storage runtime override
    try {
      const localUrl = window.localStorage.getItem('nightbite_supabase_url');
      const localKey = window.localStorage.getItem('nightbite_supabase_key');
      if (localUrl && localKey) {
        supabaseInstance = createProxiedClient(localKey);
        configuredFlag = true;
        configError = null;
        return { configured: true, error: null };
      }
    } catch {
      // Ignore storage access errors
    }

    // 2. Check server-side public-config API
    try {
      const res = await fetch('/api/public-config', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          configured: boolean;
          anonKey: string | null;
          error: string | null;
        };

        if (data.configured && data.anonKey) {
          supabaseInstance = createProxiedClient(data.anonKey);
          configuredFlag = true;
          configError = null;
          return { configured: true, error: null };
        }
      }
    } catch {
      // Fallback to compile-time Vite env vars if /api/public-config is unavailable
    }

    // 3. Check compile-time Vite env vars
    const fallbackUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
    const fallbackKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

    const validFallback =
      fallbackUrl.length > 0 &&
      fallbackKey.length > 0 &&
      !fallbackUrl.includes('your-project-ref') &&
      !fallbackKey.includes('your-supabase-anon-key');

    if (validFallback) {
      supabaseInstance = createClient(fallbackUrl, fallbackKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
      configuredFlag = true;
      configError = null;
      return { configured: true, error: null };
    }

    configuredFlag = false;
    configError = 'Supabase environment variables are not configured.';
    return { configured: false, error: configError };
  })();

  return initPromise;
}

export function getSupabase(): SupabaseClient | null {
  return supabaseInstance;
}

export function isSupabaseConfigured(): boolean {
  return configuredFlag;
}

export function getSupabaseConfigError(): string | null {
  return configError;
}
