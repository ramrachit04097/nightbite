import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import type { StoreStatus } from '../../types/database';
import { formatReopenCountdown, isStoreCurrentlyOpen } from '../../utils/format';

interface StoreClosingBadgeProps {
  storeStatus?: StoreStatus;
  serverOffsetMs?: number;
}

export function StoreClosingBadge({
  storeStatus,
  serverOffsetMs = 0,
}: StoreClosingBadgeProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  const isOpenNow = storeStatus ? isStoreCurrentlyOpen(storeStatus, nowMs) : true;
  const closeAtMs = storeStatus?.close_at ? new Date(storeStatus.close_at).getTime() : NaN;
  const hasFutureScheduledClose =
    Boolean(storeStatus?.close_at) &&
    isOpenNow &&
    !Number.isNaN(closeAtMs) &&
    closeAtMs > nowMs;

  useEffect(() => {
    if (!hasFutureScheduledClose) return;
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasFutureScheduledClose, serverOffsetMs, storeStatus?.close_at, storeStatus?.is_open]);

  if (!hasFutureScheduledClose || !storeStatus?.close_at) return null;

  const closeCountdown = formatReopenCountdown(storeStatus.close_at, nowMs);
  if (closeCountdown.isDone) return null;

  return (
    <span
      role="status"
      aria-label={`Closing in ${closeCountdown.label}`}
      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-[#fff5c0] px-2 py-0.5 text-[11px] sm:text-xs font-bold text-[#0a0a0a] whitespace-nowrap shrink-0 shadow-2xs"
    >
      <Clock className="h-3 w-3 shrink-0 text-amber-800" aria-hidden="true" />
      <span>Closing in</span>
      <span className="font-[Arial] font-bold not-italic no-underline tabular-nums text-[#ff0000]">
        {closeCountdown.label}
      </span>
    </span>
  );
}
