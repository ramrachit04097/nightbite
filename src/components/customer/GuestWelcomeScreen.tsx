import { AlertCircle, Loader2 } from 'lucide-react';
import { NightBiteLogo } from '../NightBiteLogo';
import { PWAInstallButton } from '../PWAInstallButton';

interface GuestWelcomeScreenProps {
  isConfigured: boolean;
  loading: boolean;
  error: string | null;
  onContinueAsGuest: () => void;
  onOpenAdminLogin: () => void;
}

export function GuestWelcomeScreen({
  isConfigured,
  loading,
  error,
  onContinueAsGuest,
  onOpenAdminLogin,
}: GuestWelcomeScreenProps) {
  return (
    <div className="min-h-screen bg-white flex flex-col justify-between px-5 py-8">
      <div className="h-4" />

      <main className="mx-auto w-full max-w-sm">
        <div className="flex flex-col items-start">
          <NightBiteLogo size="lg" />
          <h1 className="mt-6 font-display text-2xl font-bold tracking-tight text-neutral-900">
            Late night cravings? We&apos;ve got you.
          </h1>
          <p className="mt-1.5 text-xs font-medium text-neutral-500">
            Self pickup at the designated room
          </p>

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
            disabled={loading || !isConfigured}
            className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0F5132] px-5 text-sm font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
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
        <span>NightBite</span>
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
