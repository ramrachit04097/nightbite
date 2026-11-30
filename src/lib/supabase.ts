import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://ubdbelkleezmjiiuugoma.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InViZGJlbGtlezmjiiuugomaIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NzY3MjUsImV4cCI6MjExMTU1MjcyNX0.VCo6MbXjl-6WPdHTrndHDS2ftIdOMxhObcrIauact-w';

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
      // Fallback to compile-time Vite env vars
    }

    const fallbackUrl =
      (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || DEFAULT_SUPABASE_URL;
    const fallbackKey =
      (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
      DEFAULT_SUPABASE_ANON_KEY;

    const activeKey =
      fallbackKey.includes('your-supabase-anon-key') || !fallbackKey
        ? DEFAULT_SUPABASE_ANON_KEY
        : fallbackKey;

    try {
      supabaseInstance = createProxiedClient(activeKey);
      configuredFlag = true;
      configError = null;
      return { configured: true, error: null };
    } catch (err) {
      configuredFlag = false;
      configError = err instanceof Error ? err.message : 'Failed to initialize Supabase client.';
      return { configured: false, error: configError };
    }
  })();

  return initPromise;
}

export function getSupabase(): SupabaseClient | null {
  return supabaseInstance;
}

export function isSupabaseConfigured(): boolean {
  return true;
}

export function getSupabaseConfigError(): string | null {
  return configError;
}
