import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install NightBite App"
        className={
          compact
            ? 'inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#0F5132]/30 bg-emerald-50/70 px-2.5 text-xs font-semibold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white shrink-0'
            : 'mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-50'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{compact ? 'Install' : 'Install NightBite App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install NightBite App on iOS"
          className={
            compact
              ? 'inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#0F5132]/30 bg-emerald-50/70 px-2.5 text-xs font-semibold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white shrink-0'
              : 'mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-50'
          }
        >
          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{compact ? 'Install' : 'Install App on iPhone'}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <h3
                  id="ios-install-title"
                  className="font-display text-base font-bold text-neutral-900"
                >
                  Install NightBite on iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-neutral-600">
                <li>
                  1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                </li>
                <li>
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 h-10 w-full rounded-md bg-[#0F5132] text-xs font-semibold text-white hover:bg-[#0B3D26]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
