import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_SUPABASE_URL = 'https://ubdbelkeezmjiiiugoma.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InViZGJlbGtlZXptamlpaXVnb21hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NzY3MjUsImV4cCI6MjExMTU1MjcyNX0.VCo6MbXjl-6WPdHTrndHDS2ftIdOMxhObcrIauact-w';

let supabaseInstance: SupabaseClient | null = null;
let configuredFlag = false;
let proxyActiveFlag = false;
let directBaseUrl = DEFAULT_SUPABASE_URL;
let configError: string | null = null;
let initPromise: Promise<{ configured: boolean; error: string | null }> | null = null;

function createFullProxiedClient(anonKey: string): SupabaseClient {
  const proxyUrl = `${window.location.origin}/sb`;
  return createClient(proxyUrl, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

function createHttpProxiedClient(directUrl: string, anonKey: string): SupabaseClient {
  const normalizedOrigin = directUrl.replace(/\/+$/, '');
  const localProxyOrigin = `${window.location.origin}/sb`;

  const proxiedFetch: typeof fetch = (input, init) => {
    if (typeof input === 'string' && input.startsWith(normalizedOrigin)) {
      const rewritten = `${localProxyOrigin}${input.slice(normalizedOrigin.length)}`;
      return fetch(rewritten, init);
    }
    if (input instanceof URL && input.origin === normalizedOrigin) {
      const rewritten = `${localProxyOrigin}${input.pathname}${input.search}`;
      return fetch(rewritten, init);
    }
    if (
      typeof Request !== 'undefined' &&
      input instanceof Request &&
      input.url.startsWith(normalizedOrigin)
    ) {
      const rewritten = `${localProxyOrigin}${input.url.slice(normalizedOrigin.length)}`;
      return fetch(new Request(rewritten, input), init);
    }
    return fetch(input, init);
  };

  return createClient(normalizedOrigin, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    global: {
      fetch: proxiedFetch,
    },
  });
}

function createDirectClient(directUrl: string, anonKey: string): SupabaseClient {
  return createClient(directUrl, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

async function isProxyRouteAvailable(anonKey: string): Promise<boolean> {
  try {
    const res = await fetch('/sb/auth/v1/settings', {
      headers: { apikey: anonKey },
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    return res.ok && contentType.includes('application/json');
  } catch {
    return false;
  }
}

export function resetSupabaseInit() {
  initPromise = null;
  supabaseInstance = null;
  configuredFlag = false;
  proxyActiveFlag = false;
  configError = null;
}

export async function initSupabase(): Promise<{
  configured: boolean;
  error: string | null;
}> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
    const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

    const activeUrl = (
      !envUrl || envUrl.includes('your-project-ref') ? DEFAULT_SUPABASE_URL : envUrl
    ).replace(/\/+$/, '');
    const activeKey =
      !envKey || envKey.includes('your-supabase-anon-key') ? DEFAULT_SUPABASE_ANON_KEY : envKey;

    directBaseUrl = activeUrl;

    // 1. Prefer Express backend runtime proxy when /api/public-config is active (AI Studio / full-stack server)
    try {
      const res = await fetch('/api/public-config', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as {
          configured: boolean;
          anonKey: string | null;
          error: string | null;
        };

        if (data.configured && data.anonKey) {
          supabaseInstance = createFullProxiedClient(data.anonKey);
          configuredFlag = true;
          proxyActiveFlag = true;
          configError = null;
          return { configured: true, error: null };
        }
      }
    } catch {
      // Static deployment (e.g. Vercel): fall through cleanly
    }

    // 2. Check whether static host rewrite (/sb -> Supabase) is active (e.g. Vercel vercel.json)
    try {
      const hasStaticProxy = await isProxyRouteAvailable(activeKey);
      supabaseInstance = hasStaticProxy
        ? createHttpProxiedClient(activeUrl, activeKey)
        : createDirectClient(activeUrl, activeKey);

      configuredFlag = true;
      proxyActiveFlag = hasStaticProxy;
      configError = null;
      return { configured: true, error: null };
    } catch (err) {
      configuredFlag = false;
      proxyActiveFlag = false;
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
  return configuredFlag;
}

export function isProxyActive(): boolean {
  return proxyActiveFlag;
}

export function getSupabaseBaseUrl(): string {
  return directBaseUrl;
}

export function getSupabaseConfigError(): string | null {
  return configError;
}
