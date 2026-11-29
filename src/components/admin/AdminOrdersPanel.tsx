import { useEffect, useState } from 'react';
import { AlertCircle, Eye, X } from 'lucide-react';
import { OrderStatus, type Order } from '../../types/database';
import { extractErrorMessage, formatCountdown, formatINR, formatISTDateTime } from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { ProductImage } from '../ProductImage';
import { StatusLabel } from '../StatusLabel';

export type AdminOrderTab = 'ALL' | 'PENDING' | 'ACCEPTED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';

interface AdminOrdersPanelProps {
  orders: Order[];
  activeTab: AdminOrderTab;
  serverOffsetMs: number;
  onTabChange: (tab: AdminOrderTab) => void;
  onAcceptOrder: (orderId: string) => Promise<void>;
  onRejectOrder: (orderId: string) => Promise<void>;
  onConfirmCollection: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
}

const ORDER_TABS: { id: AdminOrderTab; label: string }[] = [
  { id: 'ALL', label: 'All Orders' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'ACCEPTED', label: 'Accepted' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'CANCELLED', label: 'Cancelled' },
  { id: 'EXPIRED', label: 'Expired' },
];

type PendingAction =
  | { type: 'accept'; order: Order }
  | { type: 'reject'; order: Order }
  | { type: 'collect'; order: Order }
  | { type: 'cancel'; order: Order };

export function AdminOrdersPanel({
  orders,
  activeTab,
  serverOffsetMs,
  onTabChange,
  onAcceptOrder,
  onRejectOrder,
  onConfirmCollection,
  onCancelOrder,
}: AdminOrdersPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [processing, setProcessing] = useState(false);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);

  useEffect(() => {
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs]);

  const filteredOrders = orders.filter((o) => {
    if (activeTab === 'ALL') return true;
    return o.status === activeTab;
  });

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionError(null);
    setProcessing(true);
    try {
      if (pendingAction.type === 'accept') {
        await onAcceptOrder(pendingAction.order.id);
      } else if (pendingAction.type === 'reject') {
        await onRejectOrder(pendingAction.order.id);
      } else if (pendingAction.type === 'collect') {
        await onConfirmCollection(pendingAction.order.id);
      } else if (pendingAction.type === 'cancel') {
        await onCancelOrder(pendingAction.order.id);
      }
      setPendingAction(null);
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Failed to process order action.'));
      setPendingAction(null);
    } finally {
      setProcessing(false);
    }
  };

  const dialogConfig = (() => {
    if (!pendingAction) return null;
    const num = `#${pendingAction.order.order_number}`;
    switch (pendingAction.type) {
      case 'accept':
        return {
          title: `Accept Order ${num}?`,
          description:
            'This will reserve the requested inventory atomically and start the 15-minute hostel room collection timer.',
          confirmLabel: 'ACCEPT ORDER',
          tone: 'primary' as const,
        };
      case 'reject':
        return {
          title: `Reject Order ${num}?`,
          description:
            'The order will be marked REJECTED without reserving stock. The customer will still not be able to place another order tonight.',
          confirmLabel: 'REJECT ORDER',
          tone: 'danger' as const,
        };
      case 'collect':
        return {
          title: `Confirm Collection for ${num}?`,
          description:
            'Confirm that the student has collected the snacks. Reserved inventory will be permanently deducted and the order marked COMPLETED.',
          confirmLabel: 'CONFIRM COLLECTION',
          tone: 'primary' as const,
        };
      case 'cancel':
        return {
          title: `Cancel Order ${num}?`,
          description:
            'Reserved inventory for this accepted order will be released back to available stock.',
          confirmLabel: 'CANCEL ORDER',
          tone: 'danger' as const,
        };
    }
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-1">
        {ORDER_TABS.map((tab) => {
          const count =
            tab.id === 'ALL'
              ? orders.length
              : orders.filter((o) => o.status === tab.id).length;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActionError(null);
                onTabChange(tab.id);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              {tab.label}{' '}
              <span className="ml-1 font-mono text-[11px] tabular-nums text-neutral-400">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="text-red-700 hover:text-red-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {filteredOrders.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500">
          No orders in this tab.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((order) => {
            const countdown =
              order.status === OrderStatus.ACCEPTED && order.collection_deadline
                ? formatCountdown(order.collection_deadline, nowMs)
                : null;

            return (
              <div
                key={order.id}
                className="rounded-lg border border-neutral-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 pb-3">
                  <div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm font-bold text-neutral-900">
                        #{order.order_number}
                      </span>
                      <StatusLabel status={order.status} />
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-neutral-500">
                      Customer: {order.user_id}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="font-mono text-base font-bold tabular-nums text-neutral-900">
                      {formatINR(order.total_amount)}
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      Placed: {formatISTDateTime(order.created_at)}
                    </p>
                  </div>
                </div>

                {/* Items */}
                <div className="mt-3 space-y-1.5">
                  {(order.order_items ?? []).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between text-xs text-neutral-700"
                    >
                      <span>
                        {item.product_name_snapshot}{' '}
                        <span className="text-neutral-400">({item.pack_size_snapshot})</span> ×{' '}
                        <span className="font-mono font-semibold tabular-nums">
                          {item.quantity}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-neutral-900">
                        {formatINR(item.subtotal)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Timestamps & Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3">
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-neutral-500">
                    {order.accepted_at && (
                      <span>Accepted: {formatISTDateTime(order.accepted_at)}</span>
                    )}
                    {order.collection_deadline && (
                      <span>Deadline: {formatISTDateTime(order.collection_deadline)}</span>
                    )}
                    {countdown && (
                      <span className="font-mono font-semibold tabular-nums text-[#0F5132]">
                        Remaining: {countdown.label}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {order.status === OrderStatus.PENDING && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPendingAction({ type: 'reject', order })}
                          className="min-h-[36px] rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          REJECT ORDER
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingAction({ type: 'accept', order })}
                          className="min-h-[36px] rounded-md bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B3D26]"
                        >
                          ACCEPT ORDER
                        </button>
                      </>
                    )}

                    {order.status === OrderStatus.ACCEPTED && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPendingAction({ type: 'cancel', order })}
                          className="min-h-[36px] rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                        >
                          CANCEL ORDER
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingAction({ type: 'collect', order })}
                          className="min-h-[36px] rounded-md bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B3D26]"
                        >
                          CONFIRM COLLECTION
                        </button>
                      </>
                    )}

                    {(order.status === OrderStatus.COMPLETED ||
                      order.status === OrderStatus.CANCELLED ||
                      order.status === OrderStatus.EXPIRED ||
                      order.status === OrderStatus.REJECTED) && (
                      <button
                        type="button"
                        onClick={() => setDetailOrder(order)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Details</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {dialogConfig && (
        <ConfirmDialog
          open={Boolean(pendingAction)}
          title={dialogConfig.title}
          description={dialogConfig.description}
          confirmLabel={dialogConfig.confirmLabel}
          tone={dialogConfig.tone}
          loading={processing}
          onConfirm={handleConfirmAction}
          onCancel={() => setPendingAction(null)}
        />
      )}

      {/* Order Details Modal */}
      {detailOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-6">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-mono text-base font-bold text-neutral-900">
                  Order #{detailOrder.order_number}
                </h3>
                <div className="mt-1">
                  <StatusLabel status={detailOrder.status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                aria-label="Close details"
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-2 rounded-md bg-neutral-50 p-3 text-xs">
              <div>
                <dt className="text-neutral-500">Customer UUID</dt>
                <dd className="mt-0.5 font-mono text-[11px] break-all text-neutral-900">
                  {detailOrder.user_id}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">Created At</dt>
                <dd className="mt-0.5 text-neutral-900">{formatISTDateTime(detailOrder.created_at)}</dd>
              </div>
              {detailOrder.accepted_at && (
                <div>
                  <dt className="text-neutral-500">Accepted At</dt>
                  <dd className="mt-0.5 text-neutral-900">{formatISTDateTime(detailOrder.accepted_at)}</dd>
                </div>
              )}
              {detailOrder.collected_at && (
                <div>
                  <dt className="text-neutral-500">Collected At</dt>
                  <dd className="mt-0.5 text-neutral-900">{formatISTDateTime(detailOrder.collected_at)}</dd>
                </div>
              )}
              {detailOrder.cancelled_at && (
                <div>
                  <dt className="text-neutral-500">Cancelled At</dt>
                  <dd className="mt-0.5 text-neutral-900">{formatISTDateTime(detailOrder.cancelled_at)}</dd>
                </div>
              )}
              {detailOrder.expired_at && (
                <div>
                  <dt className="text-neutral-500">Expired At</dt>
                  <dd className="mt-0.5 text-neutral-900">{formatISTDateTime(detailOrder.expired_at)}</dd>
                </div>
              )}
            </dl>

            <div className="mt-4 divide-y divide-neutral-100 border-t border-neutral-200">
              {(detailOrder.order_items ?? []).map((item) => (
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
                      {item.pack_size_snapshot} · {formatINR(item.unit_price_snapshot)} ×{' '}
                      {item.quantity}
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-neutral-900">
                    {formatINR(item.subtotal)}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-3 border-t border-neutral-200 pt-3 flex items-center justify-between text-sm font-semibold">
              <span>Total</span>
              <span className="font-mono tabular-nums">{formatINR(detailOrder.total_amount)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
