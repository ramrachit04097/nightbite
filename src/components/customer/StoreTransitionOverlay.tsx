import { DoorOpen, Moon } from 'lucide-react';
import { getStoreConfig, type StoreId } from '../../types/database';
import { formatReopenTime } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { StoreSelector } from '../StoreSelector';

export type StoreTransitionMode = 'opening' | 'closing';
export type StoreTransitionPhase = 'idle' | 'entering' | 'exiting';

interface StoreTransitionOverlayProps {
  mode: StoreTransitionMode;
  phase: Exclude<StoreTransitionPhase, 'idle'>;
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  reopenAt: string | null;
  serverOffsetMs?: number;
}

export function StoreTransitionOverlay({
  mode,
  phase,
  selectedStore,
  onSelectStore,
  reopenAt,
  serverOffsetMs = 0,
}: StoreTransitionOverlayProps) {
  const activeStore = getStoreConfig(selectedStore);
  const isOpening = mode === 'opening';
  const isExiting = phase === 'exiting';

  const nowMs = Date.now() + serverOffsetMs;
  const scheduledTime =
    !isOpening && reopenAt && new Date(reopenAt).getTime() > nowMs
      ? formatReopenTime(reopenAt, nowMs)
      : null;

  const containerClass = `fixed inset-0 z-[35] overflow-y-auto bg-white pb-24 ${
    isExiting
      ? 'pointer-events-none nb-overlay-exit'
      : isOpening
        ? ''
        : 'nb-overlay-enter'
  }`;

  const cardThemeClass = isOpening
    ? 'border-emerald-200 bg-gradient-to-b from-emerald-50/75 via-white to-white'
    : 'border-red-200 bg-gradient-to-b from-red-50/75 via-white to-white';

  const iconThemeClass = isOpening
    ? 'bg-[#0F5132] text-white'
    : 'bg-red-700 text-white';

  const subtitleClass = isOpening ? 'text-[#0F5132]' : 'text-red-700';

  const messageBoxClass = isOpening
    ? 'border-emerald-200 bg-emerald-50/60'
    : 'border-red-200 bg-red-50/50';

  const messageTextClass = isOpening ? 'text-[#0F5132]' : 'text-red-800';

  return (
    <div className={containerClass} role="status" aria-live="polite">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2 min-w-0">
            <NightBiteLogo size="sm" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-3">
        <div className="mb-3 flex items-center justify-between">
          <StoreSelector
            compact
            selectedStore={selectedStore}
            onSelectStore={onSelectStore}
          />
        </div>

        <div className="mx-auto max-w-md pt-9">
          <div
            className={`rounded-xl border p-6 text-center shadow-sm ${cardThemeClass} ${
              isExiting ? 'nb-open-card-exit' : 'nb-open-card-enter'
            }`}
          >
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full shadow-xs nb-open-icon-enter ${iconThemeClass}`}
            >
              {isOpening ? (
                <DoorOpen className="w-6 h-6" aria-hidden="true" />
              ) : (
                <Moon className="w-6 h-6" aria-hidden="true" />
              )}
            </div>

            <h1 className="mt-4 font-display text-xl font-bold text-neutral-900 nb-open-stagger-1">
              {isOpening
                ? `${activeStore.name} Store is Now Open!`
                : `${activeStore.name} Store is Now Closed`}
            </h1>
            <p className={`mt-1 text-xs font-medium nb-open-stagger-2 ${subtitleClass}`}>
              {isOpening
                ? `Ordering is now live at ${activeStore.name}.`
                : `Ordering has paused at ${activeStore.name}.`}
            </p>

            <div className={`mt-5 rounded-lg border px-4 py-4 nb-open-stagger-3 ${messageBoxClass}`}>
              <p className={`font-display text-sm sm:text-base font-semibold nb-open-stagger-4 ${messageTextClass}`}>
                {isOpening
                  ? 'Your midnight cravings are waiting! 🌙'
                  : scheduledTime
                    ? `Reopening at ${scheduledTime.dateTimeLabel} 🌙`
                    : 'Thanks for snacking with NightBite! 🌙'}
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
