import { useState, type FormEvent } from 'react';
import { Database, Key, Link2, Loader2, ShieldCheck } from 'lucide-react';
import { NightBiteLogo } from './NightBiteLogo';

interface SupabaseSetupModalProps {
  onConnected: () => void;
}

export function SupabaseSetupModal({ onConnected }: SupabaseSetupModalProps) {
  const [urlInput, setUrlInput] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const u = urlInput.trim();
    const k = keyInput.trim();

    if (!u || !k) {
      setError('Please enter both your Supabase URL and Anon Key.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      let normalizedUrl = u;
      const dashboardMatch = normalizedUrl.match(
        /^https?:\/\/(?:app\.)?supabase\.com\/dashboard\/project\/([a-z0-9]+)/i,
      );
      if (dashboardMatch) {
        normalizedUrl = `https://${dashboardMatch[1]}.supabase.co`;
      }
      if (!/^https?:\/\//i.test(normalizedUrl)) {
        normalizedUrl = `https://${normalizedUrl}`;
      }

      const parsed = new URL(normalizedUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Supabase URL must start with https://');
      }

      window.localStorage.setItem('nightbite_supabase_url', parsed.origin);
      window.localStorage.setItem('nightbite_supabase_key', k);

      setTimeout(() => {
        setLoading(false);
        onConnected();
      }, 400);
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : 'Invalid Supabase URL.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-[#0F5132]">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <NightBiteLogo size="sm" />
            <h1 className="font-display text-base font-bold text-neutral-900 mt-0.5">
              Connect Supabase Database
            </h1>
          </div>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-neutral-600">
          NightBite requires a Supabase PostgreSQL database for products, guest sessions, and real-time orders. Paste your project credentials below to link instantly.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Supabase Project URL
            </label>
            <div className="relative">
              <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <input
                type="text"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://your-project.supabase.co"
                className="h-11 w-full rounded-xl border border-neutral-300 pl-9 pr-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Supabase Anon / Public Key
            </label>
            <div className="relative">
              <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
              <input
                type="password"
                required
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsIn..."
                className="h-11 w-full rounded-xl border border-neutral-300 pl-9 pr-3 font-mono text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0F5132] px-4 text-sm font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>Connect Supabase</span>
              </>
            )}
          </button>
        </form>

        <p className="mt-4 text-[11px] text-neutral-400 text-center">
          Found in your Supabase Dashboard under Settings &gt; API.
        </p>
      </div>
    </div>
  );
}
