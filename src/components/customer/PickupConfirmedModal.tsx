import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, MapPin, Plus, X } from 'lucide-react';
import type { Order } from '../../types/database';
import { extractErrorMessage, formatCountdown } from '../../utils/format';

interface PickupConfirmedModalProps {
  order: Order;
  pickupLocation: string;
  serverOffsetMs: number;
  onExtendDeadline: (orderId: string) => Promise<void>;
  onViewOrder: () => void;
  onDismiss: () => void;
}

export function PickupConfirmedModal({
  order,
  pickupLocation,
  serverOffsetMs,
  onExtendDeadline,
  onViewOrder,
  onDismiss,
}: PickupConfirmedModalProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | null>(null);

  useEffect(() => {
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs, order.collection_deadline]);

  const countdown = order.collection_deadline
    ? formatCountdown(order.collection_deadline, nowMs)
    : null;

  const isExtended =
    Boolean(order.deadline_extended) ||
    Boolean(
      order.accepted_at &&
        order.collection_deadline &&
        new Date(order.collection_deadline).getTime() - new Date(order.accepted_at).getTime() >=
          18 * 60_000,
    );

  const handleAddFiveMinutes = async () => {
    setExtendError(null);
    setExtending(true);
    try {
      await onExtendDeadline(order.id);
    } catch (err) {
      setExtendError(extractErrorMessage(err, 'Could not add 5 minutes.'));
    } finally {
      setExtending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pickup-popup-title"
    >
      <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-[#0F5132] shrink-0">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F5132]">
                Ready for Pickup
              </p>
              <h2
                id="pickup-popup-title"
                className="font-display text-xl sm:text-2xl font-extrabold tracking-tight tabular-nums text-neutral-950"
              >
                Order #{order.order_number}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close pickup popup"
            className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Large Pickup Location Highlight */}
        <div className="mt-5 rounded-xl border-2 border-[#0F5132] bg-emerald-50/70 p-5 text-center">
          <p className="inline-flex items-center justify-center gap-1.5 text-xs font-bold uppercase tracking-widest text-[#0F5132]">
            <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Pickup Location</span>
          </p>
          <p className="mt-2 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950 break-words">
            {pickupLocation}
          </p>
        </div>

        {/* Live Timer + Add 5 Min Once */}
        {countdown && (
          <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600">
                  <Clock className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                  <span>Pickup Timer</span>
                </p>
                <p className="mt-0.5 font-mono text-2xl font-bold tabular-nums text-[#0F5132]">
                  {countdown.label}
                </p>
              </div>

              {isExtended ? (
                <span className="rounded-md border border-emerald-200 bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-[#0F5132]">
                  +5 min added
                </span>
              ) : (
                <button
                  type="button"
                  disabled={extending || countdown.isExpired}
                  onClick={() => void handleAddFiveMinutes()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#0F5132] bg-white px-3.5 text-xs font-bold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {extending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>Add 5 Min</span>
                </button>
              )}
            </div>
            <p className="mt-2 text-[11px] text-neutral-500">
              {isExtended
                ? 'Extra 5 minutes added. Collect your order before the timer ends.'
                : 'Need a little more time? You can add 5 minutes once.'}
            </p>
          </div>
        )}

        {extendError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{extendError}</span>
          </div>
        )}

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={onViewOrder}
            className="flex h-11 flex-1 items-center justify-center rounded-lg bg-[#0F5132] px-4 text-xs font-semibold tracking-wide text-white hover:bg-[#0B3D26]"
          >
            VIEW MY ORDER
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="flex h-11 items-center justify-center rounded-lg border border-neutral-300 bg-white px-4 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
