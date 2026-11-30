import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Loader2, Lock } from 'lucide-react';
import { getStoreConfig, type StoreId } from '../../types/database';
import { NightBiteLogo } from '../NightBiteLogo';
import { StoreSelector } from '../StoreSelector';

interface AdminLoginScreenProps {
  isConfigured: boolean;
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  onLogin: (email: string, password: string, storeId: StoreId) => Promise<void>;
  onBackToStore: () => void;
}

export function AdminLoginScreen({
  isConfigured,
  selectedStore,
  onSelectStore,
  onLogin,
  onBackToStore,
}: AdminLoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeStore = getStoreConfig(selectedStore);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Enter both admin username and password.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onLogin(email, password, selectedStore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 flex flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-sm">
        <button
          type="button"
          onClick={onBackToStore}
          className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to {activeStore.name} Store</span>
        </button>

        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <NightBiteLogo size="sm" />
            <Lock className="w-4 h-4 text-neutral-400" aria-hidden="true" />
          </div>

          <h1 className="mt-5 font-display text-lg font-bold text-neutral-900">
            {activeStore.name} Admin Sign In
          </h1>
          <p className="mt-1 text-xs text-neutral-500">
            Separate admin portal for {activeStore.name} store only.
          </p>

          <div className="mt-4">
            <StoreSelector
              selectedStore={selectedStore}
              onSelectStore={(nextStore) => {
                setError(null);
                onSelectStore(nextStore);
              }}
              label="Select Admin Store"
            />
          </div>

          {!isConfigured && (
            <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              Configure <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> first.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="admin-username" className="block text-xs font-medium text-neutral-700">
                Admin Username
              </label>
              <input
                id="admin-username"
                type="text"
                autoComplete="username"
                required
                placeholder={selectedStore === 'vedavati' ? 'adminvedavati' : 'Admin username'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium text-neutral-700">
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm text-neutral-900 focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !isConfigured}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#0F5132] px-4 text-sm font-semibold text-white hover:bg-[#0B3D26] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Signing in...</span>
                </>
              ) : (
                <span>Sign In to {activeStore.name}</span>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
