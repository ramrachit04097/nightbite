import { useEffect, useRef, useState } from 'react';
import { Clock, Moon } from 'lucide-react';
import type { StoreStatus } from '../../types/database';
import {
  formatReopenCountdown,
  formatReopenTime,
  isStoreCurrentlyOpen,
} from '../../utils/format';

interface StoreClosedBannerProps {
  storeStatus: StoreStatus;
  serverOffsetMs: number;
}

export function StoreClosedBanner({ storeStatus, serverOffsetMs }: StoreClosedBannerProps) {
  const bannerRef = useRef<HTMLElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  const isOpenNow = isStoreCurrentlyOpen(storeStatus, nowMs);
  const closeAtMs = storeStatus.close_at ? new Date(storeStatus.close_at).getTime() : NaN;
  const hasFutureScheduledClose =
    isOpenNow && !Number.isNaN(closeAtMs) && closeAtMs > nowMs;

  const isVisible = !isOpenNow || hasFutureScheduledClose;

  useEffect(() => {
    if (!isVisible) return;
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isVisible, serverOffsetMs, storeStatus.close_at, storeStatus.reopen_at, storeStatus.is_open]);

  useEffect(() => {
    if (!isVisible) {
      document.documentElement.style.setProperty('--store-banner-height', '0px');
      return;
    }

    const updateHeight = () => {
      const h = bannerRef.current?.offsetHeight ?? 0;
      document.documentElement.style.setProperty('--store-banner-height', `${h}px`);
    };

    updateHeight();

    const observer =
      typeof ResizeObserver !== 'undefined' && bannerRef.current
        ? new ResizeObserver(updateHeight)
        : null;
    if (observer && bannerRef.current) {
      observer.observe(bannerRef.current);
    }

    return () => {
      observer?.disconnect();
      document.documentElement.style.setProperty('--store-banner-height', '0px');
    };
  }, [isVisible, isOpenNow, storeStatus.closed_message, storeStatus.close_at, storeStatus.reopen_at]);

  if (!isVisible) return null;

  const closedMsg = storeStatus.closed_message?.trim() ?? '';
  const reopenCountdown = storeStatus.reopen_at
    ? formatReopenCountdown(storeStatus.reopen_at, nowMs)
    : null;
  const reopenTime = storeStatus.reopen_at
    ? formatReopenTime(storeStatus.reopen_at, nowMs)
    : null;

  if (hasFutureScheduledClose && storeStatus.close_at) {
    const closeCountdown = formatReopenCountdown(storeStatus.close_at, nowMs);
    const closeTime = formatReopenTime(storeStatus.close_at, nowMs);

    return (
      <aside
        ref={bannerRef}
        aria-label="Scheduled store closure countdown"
        className="sticky top-0 z-40 w-full border-b border-amber-300 bg-amber-600 px-4 py-2 text-white shadow-sm"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-700 text-white">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <p className="font-semibold leading-snug break-words">
              Store closing{closeTime ? ` at ${closeTime.dateTimeLabel}` : ' soon'}
            </p>
          </div>

          {!closeCountdown.isDone && (
            <div className="flex items-center gap-1.5 rounded-md bg-amber-700/90 px-2.5 py-1 text-xs font-medium shrink-0">
              <span>Closes in</span>
              <span className="font-display font-bold tabular-nums">
                {closeCountdown.label}
              </span>
            </div>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside
      ref={bannerRef}
      aria-label="Store closed announcement"
      className="sticky top-0 z-40 w-full border-b border-red-400 bg-red-600 px-4 py-2 text-white shadow-sm"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-700 text-white">
            <Moon className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <p className="font-semibold leading-snug break-words">
            Store is currently closed
            {closedMsg ? `: ${closedMsg}` : '.'}
            {reopenTime ? ` · Opens ${reopenTime.dateTimeLabel}` : ''}
          </p>
        </div>

        {reopenCountdown && !reopenCountdown.isDone && (
          <div className="flex items-center gap-1.5 rounded-md bg-red-700/90 px-2.5 py-1 text-xs font-medium shrink-0">
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Opens in</span>
            <span className="font-display font-bold tabular-nums">
              {reopenCountdown.label}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
