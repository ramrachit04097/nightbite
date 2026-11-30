import { useEffect, useState } from 'react';
import { Clock, Moon, ReceiptText, User } from 'lucide-react';
import { getStoreConfig, type StoreId } from '../../types/database';
import { formatReopenCountdown, formatReopenTime } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { StoreSelector } from '../StoreSelector';

interface StoreClosedViewProps {
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  customerUserId: string;
  closedMessage: string;
  reopenAt: string | null;
  hasActiveOrder: boolean;
  onViewOrders: () => void;
}

export function StoreClosedView({
  selectedStore,
  onSelectStore,
  customerUserId,
  closedMessage,
  reopenAt,
  hasActiveOrder,
  onViewOrders,
}: StoreClosedViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!reopenAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reopenAt]);

  const activeStore = getStoreConfig(selectedStore);
  const shortId = customerUserId ? customerUserId.slice(0, 8) : 'guest';
  const trimmedMessage = closedMessage.trim();
  const countdown = reopenAt ? formatReopenCountdown(reopenAt, nowMs) : null;
  const scheduledTime = reopenAt ? formatReopenTime(reopenAt, nowMs) : null;

  return (
    <div className="min-h-screen bg-white pb-24">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <NightBiteLogo size="sm" />
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs text-neutral-700">
              <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0F5132] text-white">
                <User className="w-3 h-3" />
              </div>
              <span className="font-mono font-medium text-[11px] text-neutral-800">
                #{shortId}
              </span>
            </div>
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
        </div>
      </main>
    </div>
  );
}
