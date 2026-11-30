import { useEffect, useRef, useState } from 'react';
import { Clock, MapPin, ReceiptText } from 'lucide-react';
import { OrderStatus, type Order } from '../../types/database';
import { formatCountdown, formatINR, formatISTDateTime } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { ProductImage } from '../ProductImage';
import { StatusLabel } from '../StatusLabel';

interface CustomerOrdersProps {
  orders: Order[];
  loading: boolean;
  serverOffsetMs: number;
  pickupLocation: string;
  onExpireOverdue: () => Promise<void>;
  onBrowseSnacks: () => void;
}

export function CustomerOrders({
  orders,
  loading,
  serverOffsetMs,
  pickupLocation,
  onExpireOverdue,
  onBrowseSnacks,
}: CustomerOrdersProps) {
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
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2.5 px-4">
          <NightBiteLogo size="sm" showText={false} />
          <h1 className="font-display text-base font-bold text-neutral-900">My Orders</h1>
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
              No orders yet.
            </p>
            <p className="mt-1 text-xs text-neutral-500">
              Your late-night snack orders will appear here.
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
                  serverNowMs={nowMs}
                  pickupLocation={pickupLocation}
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
  serverNowMs,
  pickupLocation,
}: {
  order: Order;
  serverNowMs: number;
  pickupLocation: string;
}) {
  const isAccepted = order.status === OrderStatus.ACCEPTED && order.collection_deadline;
  const countdown = isAccepted
    ? formatCountdown(order.collection_deadline!, serverNowMs)
    : null;

  return (
    <div className="rounded-lg border-2 border-[#0F5132] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-sm font-bold text-neutral-900">
            ORDER #{order.order_number}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {formatISTDateTime(order.created_at)}
          </p>
        </div>
        <StatusLabel status={order.status} readyText />
      </div>

      {isAccepted && countdown ? (
        <div className="mt-4 rounded-md border border-emerald-200 bg-emerald-50/70 p-3.5">
          <div className="flex items-center justify-between text-xs text-neutral-700">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <MapPin className="w-3.5 h-3.5 text-[#0F5132] shrink-0" aria-hidden="true" />
              Collection location: <strong className="text-neutral-900">{pickupLocation}</strong>
            </span>
          </div>

          <div className="mt-3 flex items-baseline justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700">
              <Clock className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
              Countdown
            </span>
            <span className="font-mono text-2xl font-bold tabular-nums text-[#0F5132]">
              {countdown.label}
            </span>
          </div>

          <p className="mt-2 text-xs font-medium text-neutral-700">
            Please collect your order within 15 minutes.
          </p>
        </div>
      ) : (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Waiting for order confirmation from the NightBite team.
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
            <span className="font-mono text-xs font-semibold tabular-nums text-neutral-900">
              {formatINR(item.subtotal)}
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
    </div>
  );
}

function OrderHistoryCard({ order }: { order: Order }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-bold text-neutral-900">
            ORDER #{order.order_number}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {formatISTDateTime(order.created_at)}
          </p>
        </div>
        <StatusLabel status={order.status} />
      </div>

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
            <span className="font-mono text-xs font-medium tabular-nums text-neutral-800">
              {formatINR(item.subtotal)}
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
