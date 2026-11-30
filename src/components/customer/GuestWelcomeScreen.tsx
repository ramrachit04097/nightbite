import { AlertCircle, Loader2, Moon } from 'lucide-react';
import type { StoreStatus } from '../../types/database';
import { NightBiteLogo } from '../NightBiteLogo';
import { PWAInstallButton } from '../PWAInstallButton';

interface GuestWelcomeScreenProps {
  isConfigured: boolean;
  loading: boolean;
  error: string | null;
  storeStatus: StoreStatus;
  onContinueAsGuest: () => void;
  onOpenAdminLogin: () => void;
}

export function GuestWelcomeScreen({
  isConfigured,
  loading,
  error,
  storeStatus,
  onContinueAsGuest,
  onOpenAdminLogin,
}: GuestWelcomeScreenProps) {
  const isClosed = !storeStatus.is_open;
  const closedMessage = storeStatus.closed_message.trim();

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between px-5 py-8">
      <div className="h-4" />

      <main className="mx-auto w-full max-w-sm">
        <div className="flex flex-col items-start">
          <NightBiteLogo size="lg" />
          <h1 className="mt-6 font-display text-2xl font-bold tracking-tight text-neutral-900">
            Late night cravings? We&apos;ve got you.
          </h1>

          {isClosed && (
            <div
              role="status"
              className="mt-5 w-full rounded-lg border border-red-200 bg-red-50/70 p-4"
            >
              <div className="flex items-center gap-2 text-red-800">
                <Moon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <p className="font-display text-sm font-bold">Store is Closed</p>
              </div>
              {closedMessage ? (
                <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-neutral-800">
                  {closedMessage}
                </p>
              ) : (
                <p className="mt-1.5 text-xs leading-relaxed text-red-700">
                  Ordering is currently paused. Please check back soon.
                </p>
              )}
            </div>
          )}

          {!isConfigured && (
            <div className="mt-5 w-full rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
              <p className="font-semibold">Supabase Setup Required</p>
              <p className="mt-1">
                Configure <code className="font-mono font-medium">VITE_SUPABASE_URL</code> and{' '}
                <code className="font-mono font-medium">VITE_SUPABASE_ANON_KEY</code> in your environment, and run{' '}
                <code className="font-mono font-medium">supabase/migrations/001_nightbite_schema.sql</code> in your Supabase SQL Editor.
              </p>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 flex w-full items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onContinueAsGuest}
            disabled={loading || !isConfigured || isClosed}
            className="mt-7 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0F5132] px-5 text-sm font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isClosed ? (
              <span>STORE CLOSED</span>
            ) : loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>CONNECTING...</span>
              </>
            ) : (
              <span>CONTINUE AS GUEST</span>
            )}
          </button>

          <PWAInstallButton />
        </div>
      </main>

      <footer className="mx-auto w-full max-w-sm pt-8 flex items-center justify-between text-xs text-neutral-400">
        <span>Pickup: {storeStatus.pickup_location}</span>
        <button
          type="button"
          onClick={onOpenAdminLogin}
          className="py-2 text-neutral-500 underline-offset-4 hover:text-neutral-800 hover:underline"
        >
          Admin Login
        </button>
      </footer>
    </div>
  );
}
