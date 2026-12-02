import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, Hourglass, Loader2, MapPin, Plus, ReceiptText } from 'lucide-react';
import {
  getStoreConfig,
  OrderStatus,
  type Order,
  type QueuePositionInfo,
  type StoreId,
  type StoreStatus,
} from '../../types/database';
import {
  extractErrorMessage,
  formatCountdown,
  formatINR,
  formatISTDateTime,
} from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { NightBiteLogo } from '../NightBiteLogo';
import { ProductImage } from '../ProductImage';
import { StatusLabel } from '../StatusLabel';
import { StoreClosingBadge } from './StoreClosingBadge';

interface CustomerOrdersProps {
  selectedStore: StoreId;
  orders: Order[];
  queueInfoMap: Record<string, QueuePositionInfo>;
  loading: boolean;
  serverOffsetMs: number;
  pickupLocation: string;
  storeStatus?: StoreStatus;
  onExpireOverdue: () => Promise<void>;
  onExtendDeadline: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onBrowseSnacks: () => void;
}

export function CustomerOrders({
  selectedStore,
  orders,
  queueInfoMap,
  loading,
  serverOffsetMs,
  pickupLocation,
  storeStatus,
  onExpireOverdue,
  onExtendDeadline,
  onCancelOrder,
  onBrowseSnacks,
}: CustomerOrdersProps) {
  const activeStore = getStoreConfig(selectedStore);
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const expiredTriggerRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setNowMs(Date.now() + serverOffsetMs);
    const hasAccepted = orders.some((o) => o.status === OrderStatus.ACCEPTED);
    if (!hasAccepted) return;

    const timer = window.setInterval(() => {
      const currentServerNow = Date.now() + serverOffsetMs;
      setNowMs(currentServerNow);

      for (const order of orders) {
        if (
          order.status === OrderStatus.ACCEPTED &&
          order.collection_deadline &&
          new Date(order.collection_deadline).getTime() <= currentServerNow &&
          !expiredTriggerRef.current.has(order.id)
        ) {
          expiredTriggerRef.current.add(order.id);
          void onExpireOverdue();
        }
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [orders, serverOffsetMs, onExpireOverdue]);

  const activeOrder = orders.find(
    (o) => o.status === OrderStatus.ACCEPTED || o.status === OrderStatus.PENDING,
  );
  const pastOrders = orders.filter((o) => o.id !== activeOrder?.id);

  return (
    <div className="min-h-screen bg-white pb-24">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2.5 px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <NightBiteLogo size="sm" showText={false} />
            <h1 className="font-display text-base font-bold text-neutral-900 truncate">
              My Orders · {activeStore.name}
            </h1>
          </div>
          <StoreClosingBadge storeStatus={storeStatus} serverOffsetMs={serverOffsetMs} />
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-4 space-y-6">
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="h-32 rounded-lg border border-neutral-200 bg-neutral-50 animate-pulse" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="pt-14 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100 text-neutral-400">
              <ReceiptText className="w-6 h-6" aria-hidden="true" />
            </div>
            <p className="mt-4 font-display text-base font-semibold text-neutral-900">
              No orders yet in {activeStore.name}.
            </p>
            <p className="mt-1 text-xs text-neutral-500">
              Your late-night snack orders for {activeStore.name} will appear here.
            </p>
            <button
              type="button"
              onClick={onBrowseSnacks}
              className="mt-6 inline-flex h-11 items-center justify-center rounded-lg bg-[#0F5132] px-6 text-xs font-semibold tracking-wide text-white hover:bg-[#0B3D26]"
            >
              BROWSE SNACKS
            </button>
          </div>
        ) : (
          <>
            {activeOrder && (
              <section aria-labelledby="active-order-heading">
                <h2
                  id="active-order-heading"
                  className="mb-2.5 text-xs font-semibold tracking-wide text-neutral-500"
                >
                  Active Order
                </h2>
                <ActiveOrderCard
                  order={activeOrder}
                  queueInfo={queueInfoMap[activeOrder.id]}
                  serverNowMs={nowMs}
                  pickupLocation={pickupLocation}
                  onExtendDeadline={onExtendDeadline}
                  onCancelOrder={onCancelOrder}
                />
              </section>
            )}

            {pastOrders.length > 0 && (
              <section aria-labelledby="order-history-heading">
                <h2
                  id="order-history-heading"
                  className="mb-2.5 text-xs font-semibold tracking-wide text-neutral-500"
                >
                  Order History
                </h2>
                <div className="space-y-3">
                  {pastOrders.map((order) => (
                    <OrderHistoryCard key={order.id} order={order} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function ActiveOrderCard({
  order,
  queueInfo,
  serverNowMs,
  pickupLocation,
  onExtendDeadline,
  onCancelOrder,
}: {
  order: Order;
  queueInfo?: QueuePositionInfo;
  serverNowMs: number;
  pickupLocation: string;
  onExtendDeadline: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}) {
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const isAccepted = order.status === OrderStatus.ACCEPTED && order.collection_deadline;
  const countdown = isAccepted
    ? formatCountdown(order.collection_deadline!, serverNowMs)
    : null;

  const isExtended =
    Boolean(order.deadline_extended) ||
    Boolean(
      order.accepted_at &&
        order.collection_deadline &&
        new Date(order.collection_deadline).getTime() - new Date(order.accepted_at).getTime() >=
          18 * 60_000,
    );

  const handleExtend = async () => {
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

  const handleConfirmCancel = async () => {
    setCancelError(null);
    setCancelling(true);
    try {
      await onCancelOrder(order.id);
      setCancelConfirmOpen(false);
    } catch (err) {
      setCancelError(extractErrorMessage(err, 'Could not cancel order.'));
      setCancelConfirmOpen(false);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="rounded-lg border-2 border-[#0F5132] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <span style={{ fontFamily: 'Courier New, Courier, monospace' }} className="text-xs sm:text-sm font-bold uppercase tracking-wider text-neutral-700">
              Order Number
            </span>
            <span style={{ fontFamily: 'monospace' }} className="inline-flex items-center rounded-lg bg-emerald-100 px-3 py-0.5 font-display text-xl sm:text-2xl font-extrabold tabular-nums text-[#0F5132] shadow-xs">
              #{order.order_number}
            </span>
          </div>
          <p style={{ fontFamily: 'Arial, sans-serif', fontWeight: 'bold' }} className="mt-1 text-xs text-neutral-500">
            {formatISTDateTime(order.created_at)}
          </p>
        </div>
      </div>

      {isAccepted && countdown ? (
        <div className="mt-4 space-y-3">
          {/* Big Pickup Location Card shown only after admin confirms */}
          <div className="rounded-lg border-2 border-[#0F5132] bg-emerald-50/80 p-4 text-center">
            <p className="inline-flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[#0F5132]">
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Pickup Location</span>
            </p>
            <p className="mt-1.5 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950 break-words">
              {pickupLocation}
            </p>
          </div>

          {/* Live Collection Countdown + 5-min once button */}
          <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700">
                  <Clock className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                  <span>Countdown</span>
                </span>
                <p className="font-mono text-2xl font-bold tabular-nums text-[#0F5132]">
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
                  onClick={() => void handleExtend()}
                  className="inline-flex h-9 items-center gap-1 rounded-md border border-[#0F5132] bg-white px-3 text-xs font-bold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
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

            {extendError && (
              <div
                role="alert"
                className="mt-2.5 flex items-start gap-2 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{extendError}</span>
              </div>
            )}

            <p className="mt-2 text-xs font-medium text-neutral-700">
              {isExtended
                ? 'Extra 5 minutes added. Please collect your order before the timer ends.'
                : 'Please collect your order within 15 minutes (or add 5 minutes once).'}
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-lg border-2 border-amber-300 bg-amber-50/80 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-800">
              <Hourglass className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>You are in a queue</span>
            </span>
            {queueInfo && (
              <span className="rounded-md bg-amber-100 px-2.5 py-1 font-display text-xs font-bold tabular-nums text-amber-900">
                Queue Line #{queueInfo.position}
                {queueInfo.total > 1 ? ` of ${queueInfo.total}` : ''}
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-amber-900">
            Another order is currently holding the remaining stock. If that order is cancelled or expires, your order will be automatically accepted and your pickup location &amp; 15-minute timer will appear here.
          </p>
          <p className="text-[11px] font-medium text-amber-800">
            If the remaining items are collected before your turn, this queued order will be automatically rejected as out of stock.
          </p>
        </div>
      )}

      <div className="mt-4 divide-y divide-neutral-100 border-t border-neutral-100">
        {(order.order_items ?? []).map((item) => (
          <div key={item.id} className="flex items-center gap-3 py-2.5">
            <ProductImage
              src={item.product_image_snapshot}
              alt={item.product_name_snapshot}
              compact
              className="h-10 w-10 shrink-0 rounded border border-neutral-100"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-neutral-900 truncate">
                {item.product_name_snapshot}
              </p>
              <p className="text-xs text-neutral-500">
                {item.pack_size_snapshot} · Qty{' '}
                <span className="font-display font-semibold tabular-nums text-neutral-800">
                  {item.quantity}
                </span>
              </p>
            </div>
            <span className="text-right shrink-0">
              <span className="font-mono text-xs font-semibold tabular-nums text-neutral-900">
                {formatINR(item.subtotal)}
              </span>
              {item.is_combo_applied &&
                item.unit_mrp_snapshot &&
                item.unit_mrp_snapshot > item.unit_price_snapshot && (
                  <span className="block font-mono text-[10px] tabular-nums text-[#0F5132]">
                    Combo · Save{' '}
                    {formatINR((item.unit_mrp_snapshot - item.unit_price_snapshot) * item.quantity)}
                  </span>
                )}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-neutral-200 pt-2.5 flex items-center justify-between text-sm">
        <span className="font-medium text-neutral-600">Total</span>
        <span className="font-mono font-bold tabular-nums text-neutral-900">
          {formatINR(order.total_amount)}
        </span>
      </div>

      {(isAccepted || order.status === OrderStatus.PENDING) && (
        <div className="mt-4 border-t border-neutral-100 pt-3 space-y-2.5">
          {cancelError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{cancelError}</span>
            </div>
          )}
          <button
            type="button"
            disabled={cancelling}
            onClick={() => {
              setCancelError(null);
              setCancelConfirmOpen(true);
            }}
            className="flex h-10 w-full items-center justify-center rounded-lg border border-red-200 bg-red-50/70 px-4 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
          >
            {order.status === OrderStatus.PENDING ? 'Leave Queue & Cancel Order' : 'Cancel Order'}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={cancelConfirmOpen}
        title={`Cancel Order #${order.order_number}?`}
        description={
          order.status === OrderStatus.PENDING
            ? 'Are you sure you want to leave the queue and cancel this order?'
            : 'Are you sure you want to cancel this order? Reserved snacks will be released back to the store.'
        }
        confirmLabel="Yes, Cancel Order"
        cancelLabel="Keep Order"
        tone="danger"
        loading={cancelling}
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setCancelConfirmOpen(false)}
      />
    </div>
  );
}

function OrderHistoryCard({ order }: { order: Order }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-lg font-extrabold tracking-tight tabular-nums text-neutral-900 leading-tight">
            Order #{order.order_number}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {formatISTDateTime(order.created_at)}
          </p>
        </div>
        <StatusLabel status={order.status} />
      </div>

      {order.status === OrderStatus.REJECTED && (
        <div className="mt-2.5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{order.rejection_reason || 'Out of stock items'}</span>
        </div>
      )}

      <div className="mt-3 divide-y divide-neutral-100 border-t border-neutral-100">
        {(order.order_items ?? []).map((item) => (
          <div key={item.id} className="flex items-center gap-3 py-2">
            <ProductImage
              src={item.product_image_snapshot}
              alt={item.product_name_snapshot}
              compact
              className="h-10 w-10 shrink-0 rounded border border-neutral-100"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-neutral-900 truncate">
                {item.product_name_snapshot}
              </p>
              <p className="text-[11px] text-neutral-500">
                Qty{' '}
                <span className="font-display font-semibold tabular-nums text-neutral-800">
                  {item.quantity}
                </span>{' '}
                ·{' '}
                <span className="font-mono tabular-nums">
                  {formatINR(item.unit_price_snapshot)}
                </span>
              </p>
            </div>
            <span className="text-right shrink-0">
              <span className="font-mono text-xs font-medium tabular-nums text-neutral-800">
                {formatINR(item.subtotal)}
              </span>
              {item.is_combo_applied &&
                item.unit_mrp_snapshot &&
                item.unit_mrp_snapshot > item.unit_price_snapshot && (
                  <span className="block font-mono text-[10px] tabular-nums text-[#0F5132]">
                    Combo · Save{' '}
                    {formatINR((item.unit_mrp_snapshot - item.unit_price_snapshot) * item.quantity)}
                  </span>
                )}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-neutral-100 pt-2 flex items-center justify-between text-xs">
        <span className="text-neutral-500">Total Amount</span>
        <span className="font-mono font-semibold tabular-nums text-neutral-900">
          {formatINR(order.total_amount)}
        </span>
      </div>
    </div>
  );
}
