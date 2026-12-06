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

export function isStoreOnVacation(
  status: { vacation_mode_enabled?: boolean } | null | undefined,
): boolean {
  return Boolean(status?.vacation_mode_enabled);
}

export function isStoreCurrentlyOpen(
  status: {
    is_open: boolean;
    reopen_at?: string | null;
    close_at?: string | null;
    vacation_mode_enabled?: boolean;
  },
  nowMs = Date.now(),
): boolean {
  if (status.vacation_mode_enabled) {
    return false;
  }

  const reopenMs = status.reopen_at ? new Date(status.reopen_at).getTime() : NaN;
  const closeMs = status.close_at ? new Date(status.close_at).getTime() : NaN;

  if (status.is_open) {
    if (!Number.isNaN(closeMs) && closeMs <= nowMs) {
      if (!Number.isNaN(reopenMs) && reopenMs <= nowMs) {
        return true;
      }
      return false;
    }
    return true;
  }

  if (Number.isNaN(reopenMs)) return false;
  return reopenMs <= nowMs;
}

export function sanitizeSuggestionInput(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

export function formatReopenCountdown(
  reopenAtIso: string,
  nowMs = Date.now(),
): {
  remainingMs: number;
  label: string;
  isDone: boolean;
} {
  const reopenMs = new Date(reopenAtIso).getTime();
  if (Number.isNaN(reopenMs)) {
    return { remainingMs: 0, label: '0m 00s', isDone: true };
  }
  const remainingMs = Math.max(0, reopenMs - nowMs);
  if (remainingMs <= 0) {
    return { remainingMs: 0, label: '0m 00s', isDone: true };
  }

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  let label: string;
  if (days > 0) {
    label = `${days}d ${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  } else if (hours > 0) {
    label = `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  } else {
    label = `${mins}m ${String(secs).padStart(2, '0')}s`;
  }

  return {
    remainingMs,
    label,
    isDone: false,
  };
}

export function formatReopenTime(
  reopenAtIso: string,
  nowMs = Date.now(),
): {
  timeOnly: string;
  dateTimeLabel: string;
} | null {
  const target = new Date(reopenAtIso);
  if (Number.isNaN(target.getTime())) return null;

  const timeOnly = new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(target);

  const now = new Date(nowMs);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (isSameDay(target, now)) {
    return { timeOnly, dateTimeLabel: `Today, ${timeOnly}` };
  }
  if (isSameDay(target, tomorrow)) {
    return { timeOnly, dateTimeLabel: `Tomorrow, ${timeOnly}` };
  }

  const datePart = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
  }).format(target);
  return { timeOnly, dateTimeLabel: `${datePart}, ${timeOnly}` };
}

export const MIN_CART_ITEMS = 1;

export function getAvailableStock(totalStock: number, reservedStock: number): number {
  return Math.max(0, (totalStock ?? 0) - (reservedStock ?? 0));
}

export function getEffectiveMinCartItems(
  _products: { total_stock: number; reserved_stock: number; is_active?: boolean }[],
): number {
  return MIN_CART_ITEMS;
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

export function buildCustomerLabelMap(
  customers: {
    id: string;
    created_at: string;
    guest_number?: number | null;
    guest_name?: string | null;
  }[],
  orders: { user_id: string; created_at: string }[] = [],
): Record<string, string> {
  const map: Record<string, string> = {};
  const sortedCustomers = [...customers].sort((a, b) => {
    const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });

  let nextNum = 1;
  for (const customer of sortedCustomers) {
    if (customer.guest_name && customer.guest_name.trim()) {
      map[customer.id] = customer.guest_name.trim();
    } else if (
      typeof customer.guest_number === 'number' &&
      Number.isFinite(customer.guest_number) &&
      customer.guest_number > 0
    ) {
      map[customer.id] = `User ${customer.guest_number}`;
      nextNum = Math.max(nextNum, customer.guest_number + 1);
    } else {
      map[customer.id] = `User ${nextNum}`;
      nextNum += 1;
    }
  }

  const missingUsers = new Map<string, number>();
  for (const order of orders) {
    if (map[order.user_id]) continue;
    const ts = new Date(order.created_at).getTime();
    const prev = missingUsers.get(order.user_id);
    if (prev === undefined || ts < prev) {
      missingUsers.set(order.user_id, ts);
    }
  }

  const sortedMissing = [...missingUsers.entries()].sort((a, b) => {
    const diff = a[1] - b[1];
    return diff !== 0 ? diff : a[0].localeCompare(b[0]);
  });

  for (const [userId] of sortedMissing) {
    map[userId] = `User ${nextNum}`;
    nextNum += 1;
  }

  return map;
}

export function getCustomerDisplayName(
  userId: string,
  customerLabelMap?: Record<string, string>,
): string {
  return customerLabelMap?.[userId] ?? 'Guest User';
}
