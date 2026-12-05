import { useEffect, useState } from 'react';
import { Clock, DoorOpen, Moon, ReceiptText } from 'lucide-react';
import { getStoreConfig, type StoreId } from '../../types/database';
import { formatReopenCountdown, formatReopenTime } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { StoreSelector } from '../StoreSelector';

export type StoreOpeningPhase = 'closed' | 'entering' | 'exiting';

interface StoreClosedViewProps {
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  customerUserId: string;
  closedMessage: string;
  reopenAt: string | null;
  hasActiveOrder: boolean;
  onViewOrders: () => void;
  openingPhase?: StoreOpeningPhase;
  serverOffsetMs?: number;
}

export function StoreClosedView({
  selectedStore,
  onSelectStore,
  closedMessage,
  reopenAt,
  hasActiveOrder,
  onViewOrders,
  openingPhase = 'closed',
  serverOffsetMs = 0,
}: StoreClosedViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  useEffect(() => {
    if (!reopenAt || openingPhase !== 'closed') return;
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reopenAt, serverOffsetMs, openingPhase]);

  const activeStore = getStoreConfig(selectedStore);
  const trimmedMessage = closedMessage.trim();
  const countdown = reopenAt ? formatReopenCountdown(reopenAt, nowMs) : null;
  const scheduledTime = reopenAt ? formatReopenTime(reopenAt, nowMs) : null;

  const isOpening = openingPhase !== 'closed';
  const isExiting = openingPhase === 'exiting';

  const containerClass = isOpening
    ? `fixed inset-0 z-[35] overflow-y-auto bg-white pb-24 ${
        isExiting ? 'pointer-events-none nb-overlay-exit' : ''
      }`
    : 'min-h-screen bg-white pb-24';

  return (
    <div className={containerClass} role={isOpening ? 'status' : undefined} aria-live={isOpening ? 'polite' : undefined}>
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
          {isOpening ? (
            <div
              className={`rounded-xl border border-emerald-200 bg-gradient-to-b from-emerald-50/75 via-white to-white p-6 text-center shadow-sm ${
                isExiting ? 'nb-open-card-exit' : 'nb-open-card-enter'
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0F5132] text-white shadow-xs nb-open-icon-enter">
                <DoorOpen className="w-6 h-6" aria-hidden="true" />
              </div>

              <h1 className="mt-4 font-display text-xl font-bold text-neutral-900 nb-open-stagger-1">
                {activeStore.name} Store is Now Open!
              </h1>
              <p className="mt-1 text-xs font-medium text-[#0F5132] nb-open-stagger-2">
                Ordering is now live at {activeStore.name}.
              </p>

              <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-4 nb-open-stagger-3">
                <p className="font-display text-sm sm:text-base font-semibold text-[#0F5132] nb-open-stagger-4">
                  Your midnight cravings are waiting! 🌙
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-red-200 bg-red-50/50 p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
                <Moon className="w-6 h-6" aria-hidden="true" />
              </div>

              <h1 className="mt-4 font-display text-xl font-bold text-neutral-900">
                {activeStore.name} Store is Closed
              </h1>
              <p className="mt-1 text-xs font-medium text-red-700">
                Ordering is currently paused at {activeStore.name}. You can switch stores above or check back later.
              </p>

              {scheduledTime && countdown && !countdown.isDone && (
                <div className="mt-5 rounded-lg border border-emerald-200 bg-white p-4 text-left">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-neutral-600">
                      <Clock className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                      <span>Scheduled Opening Time</span>
                    </span>
                    <span className="font-display text-sm font-bold text-neutral-900">
                      {scheduledTime.dateTimeLabel}
                    </span>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between border-t border-neutral-100 pt-2.5">
                    <span className="text-xs font-medium text-neutral-500">Opens in</span>
                    <span className="font-display text-2xl font-bold tabular-nums text-[#0F5132]">
                      {countdown.label}
                    </span>
                  </div>
                </div>
              )}

              {trimmedMessage ? (
                <div className="mt-4 rounded-lg border border-neutral-200 bg-white p-4 text-left">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
                    Message from NightBite
                  </p>
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-neutral-800">
                    {trimmedMessage}
                  </p>
                </div>
              ) : !countdown ? (
                <p className="mt-3 text-sm text-neutral-600">
                  Please check back later when the store reopens.
                </p>
              ) : null}

              {hasActiveOrder && (
                <button
                  type="button"
                  onClick={onViewOrders}
                  className="mt-6 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0F5132] px-4 text-xs font-semibold text-white hover:bg-[#0B3D26]"
                >
                  <ReceiptText className="w-4 h-4" aria-hidden="true" />
                  <span>View Active Order</span>
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
