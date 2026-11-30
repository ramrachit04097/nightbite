import { getSupabaseBaseUrl, isProxyActive } from '../lib/supabase';

export function formatINR(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatISTDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatISTDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function getISTDateString(nowMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  return `${y}-${m}-${d}`;
}

export function formatCountdown(deadlineIso: string, serverNowMs: number): {
  remainingMs: number;
  label: string;
  isExpired: boolean;
} {
  const deadlineMs = new Date(deadlineIso).getTime();
  const remainingMs = Math.max(0, deadlineMs - serverNowMs);
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return {
    remainingMs,
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    isExpired: remainingMs <= 0,
  };
}

export const MIN_CART_ITEMS = 2;

export function getAvailableStock(totalStock: number, reservedStock: number): number {
  return Math.max(0, (totalStock ?? 0) - (reservedStock ?? 0));
}

export function sortProductsByAvailability<
  T extends { name: string; total_stock: number; reserved_stock: number },
>(products: T[]): T[] {
  return [...products].sort((a, b) => {
    const aAvailable = getAvailableStock(a.total_stock, a.reserved_stock) > 0;
    const bAvailable = getAvailableStock(b.total_stock, b.reserved_stock) > 0;
    if (aAvailable !== bAvailable) {
      return aAvailable ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

export function sanitizeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const STORAGE_PUBLIC_PATH_RE = /(?:\/sb)?(\/storage\/v1\/object\/public\/.+)$/i;

export function toCanonicalStorageUrl(url: string): string {
  const safe = sanitizeImageUrl(url);
  if (!safe) return url;
  const match = safe.match(STORAGE_PUBLIC_PATH_RE);
  if (!match) return safe;
  return `${getSupabaseBaseUrl()}${match[1]}`;
}

export function resolveImageCandidates(url: string | null | undefined): {
  primary: string | null;
  fallback: string | null;
} {
  const safe = sanitizeImageUrl(url);
  if (!safe) return { primary: null, fallback: null };

  const match = safe.match(STORAGE_PUBLIC_PATH_RE);
  if (!match) {
    return { primary: safe, fallback: null };
  }

  const storagePath = match[1];
  const directUrl = `${getSupabaseBaseUrl()}${storagePath}`;
  const proxiedUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/sb${storagePath}` : `/sb${storagePath}`;

  if (isProxyActive()) {
    return { primary: proxiedUrl, fallback: directUrl };
  }
  return { primary: directUrl, fallback: proxiedUrl };
}

export function extractErrorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (!err) return fallback;
  const raw = typeof err === 'string' ? err : (err as { message?: string }).message ?? fallback;
  if (raw.toLowerCase().includes('anonymous sign-ins are disabled')) {
    return "Anonymous sign-ins are disabled in Supabase. Enable 'Allow anonymous sign-ins' in Supabase Dashboard -> Authentication -> Sign In / Providers.";
  }
  if (raw === 'Failed to fetch') {
    return 'Network request failed while reaching the NightBite server. Please refresh and try again.';
  }
  // Strip PostgreSQL RPC error prefix codes like "DAILY_LIMIT_REACHED: "
  const colonIdx = raw.indexOf(': ');
  if (colonIdx > 0 && /^[A-Z0-9_]+$/.test(raw.slice(0, colonIdx))) {
    return raw.slice(colonIdx + 2);
  }
  return raw;
}
