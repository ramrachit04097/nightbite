import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, RotateCcw, Trash2, X } from 'lucide-react';
import { OrderStatus, type Order } from '../../types/database';
import {
  extractErrorMessage,
  formatCountdown,
  formatINR,
  formatISTDateTime,
  getCustomerDisplayName,
} from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { ProductImage } from '../ProductImage';
import { StatusLabel } from '../StatusLabel';

export type AdminOrderTab =
  | 'ALL'
  | 'ACCEPTED'
  | 'PENDING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REJECTED';

interface AdminOrdersPanelProps {
  orders: Order[];
  customerLabelMap: Record<string, string>;
  activeTab: AdminOrderTab;
  serverOffsetMs: number;
  onTabChange: (tab: AdminOrderTab) => void;
  onConfirmCollection: (orderId: string) => Promise<void>;
  onCancelOrder: (orderId: string) => Promise<void>;
  onDeleteOrders: (orderIds: string[]) => Promise<void>;
  onResetOrderNumbers: () => Promise<void>;
}

const ORDER_TABS: { id: AdminOrderTab; label: string }[] = [
  { id: 'ALL', label: 'All Orders' },
  { id: 'ACCEPTED', label: 'Accepted' },
  { id: 'PENDING', label: 'In Queue' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'CANCELLED', label: 'Cancelled' },
  { id: 'EXPIRED', label: 'Expired' },
  { id: 'REJECTED', label: 'Rejected' },
];

const HISTORY_STATUSES = new Set<OrderStatus>([
  OrderStatus.COMPLETED,
  OrderStatus.REJECTED,
  OrderStatus.CANCELLED,
  OrderStatus.EXPIRED,
]);

type PendingAction =
  | { type: 'collect'; order: Order }
  | { type: 'cancel'; order: Order }
  | { type: 'delete'; orderIds: string[]; label: string }
  | { type: 'reset_order_numbers' };

export function AdminOrdersPanel({
  orders,
  customerLabelMap,
  activeTab,
  serverOffsetMs,
  onTabChange,
  onConfirmCollection,
  onCancelOrder,
  onDeleteOrders,
  onResetOrderNumbers,
}: AdminOrdersPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [processing, setProcessing] = useState(false);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setNowMs(Date.now() + serverOffsetMs);
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs]);

  // Keep selectedIds pruned to existing orders
  useEffect(() => {
    const existing = new Set(orders.map((o) => o.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [orders]);

  const filteredOrders = orders.filter((o) => {
    if (activeTab === 'ALL') return true;
    return o.status === activeTab;
  });

  const queuePositionMap = new Map<string, number>();
  orders
    .filter((o) => o.status === OrderStatus.PENDING)
    .sort((a, b) => {
      const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    })
    .forEach((o, idx) => queuePositionMap.set(o.id, idx + 1));

  const filteredIds = filteredOrders.map((o) => o.id);
  const selectedInTabCount = filteredIds.filter((id) => selectedIds.has(id)).length;
  const allInTabSelected =
    filteredOrders.length > 0 && selectedInTabCount === filteredOrders.length;

  const historyOrdersInView = filteredOrders.filter((o) => HISTORY_STATUSES.has(o.status));
  const allHistoryOrders = orders.filter((o) => HISTORY_STATUSES.has(o.status));

  const toggleSelectOrder = (orderId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const toggleSelectAllInTab = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allInTabSelected) {
        for (const id of filteredIds) next.delete(id);
      } else {
        for (const id of filteredIds) next.add(id);
      }
      return next;
    });
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionError(null);
    setActionSuccess(null);
    setProcessing(true);
    try {
      if (pendingAction.type === 'collect') {
        await onConfirmCollection(pendingAction.order.id);
      } else if (pendingAction.type === 'cancel') {
        await onCancelOrder(pendingAction.order.id);
      } else if (pendingAction.type === 'delete') {
        await onDeleteOrders(pendingAction.orderIds);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of pendingAction.orderIds) next.delete(id);
          return next;
        });
      } else if (pendingAction.type === 'reset_order_numbers') {
        await onResetOrderNumbers();
        setActionSuccess('Order numbering reset — future orders will start again from #1.');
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
    switch (pendingAction.type) {
      case 'collect':
        return {
          title: `Confirm Collection for #${pendingAction.order.order_number}?`,
          description:
            'Confirm that the student has collected the snacks. Reserved inventory will be permanently deducted, the order marked COMPLETED, and any queued orders waiting on exhausted items will automatically release.',
          confirmLabel: 'CONFIRM COLLECTION',
          tone: 'primary' as const,
        };
      case 'cancel':
        return {
          title: `Cancel Order #${pendingAction.order.order_number}?`,
          description:
            pendingAction.order.status === OrderStatus.PENDING
              ? 'This queued order will be cancelled and removed from the queue.'
              : 'Reserved inventory for this accepted order will be released and any queued orders waiting for these items will automatically advance.',
          confirmLabel: 'CANCEL ORDER',
          tone: 'danger' as const,
        };
      case 'delete':
        return {
          title: `Delete ${pendingAction.label}?`,
          description:
            'Selected orders will be permanently removed from the database. Any active reserved stock on accepted orders will be released back to inventory.',
          confirmLabel: 'DELETE PERMANENTLY',
          tone: 'danger' as const,
        };
      case 'reset_order_numbers':
        return {
          title: 'Reset Order Numbering to #1?',
          description:
            'Future orders placed in this store will start numbering again from #1. Existing and past orders will keep their current order numbers.',
          confirmLabel: 'RESET TO #1',
          tone: 'primary' as const,
        };
    }
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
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

        <button
          type="button"
          onClick={() => {
            setActionError(null);
            setActionSuccess(null);
            setPendingAction({ type: 'reset_order_numbers' });
          }}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-700 transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-900"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Reset Order #</span>
        </button>
      </div>

      {/* Selection & Order History Deletion Toolbar */}
      {orders.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-3.5 py-2.5">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-700 select-none">
            <input
              type="checkbox"
              checked={allInTabSelected}
              disabled={filteredOrders.length === 0}
              onChange={toggleSelectAllInTab}
              className="h-4 w-4 rounded border-neutral-300 accent-[#0F5132]"
            />
            <span>
              {selectedIds.size > 0
                ? `${selectedIds.size} selected`
                : `Select all (${filteredOrders.length})`}
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.size > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="h-8 rounded-md border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-50"
                >
                  Clear selection
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ids = Array.from(selectedIds);
                    setPendingAction({
                      type: 'delete',
                      orderIds: ids,
                      label: ids.length === 1 ? '1 Selected Order' : `${ids.length} Selected Orders`,
                    });
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected ({selectedIds.size})</span>
                </button>
              </>
            )}

            {(historyOrdersInView.length > 0 || (activeTab === 'ALL' && allHistoryOrders.length > 0)) && (
              <button
                type="button"
                onClick={() => {
                  const targets =
                    activeTab === 'ALL' ? allHistoryOrders : historyOrdersInView;
                  setPendingAction({
                    type: 'delete',
                    orderIds: targets.map((o) => o.id),
                    label:
                      targets.length === 1
                        ? '1 Order History Record'
                        : `All Order History (${targets.length} orders)`,
                  });
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 text-xs font-medium text-red-700 hover:bg-red-100"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  Delete Order History (
                  {activeTab === 'ALL' ? allHistoryOrders.length : historyOrdersInView.length})
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {actionSuccess && (
        <div
          role="status"
          className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-[#0F5132]"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            aria-label="Dismiss notice"
            className="text-[#0F5132] hover:text-[#0B3D26]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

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
            const isSelected = selectedIds.has(order.id);
            const countdown =
              order.status === OrderStatus.ACCEPTED && order.collection_deadline
                ? formatCountdown(order.collection_deadline, nowMs)
                : null;

            return (
              <div
                key={order.id}
                className={`rounded-lg border bg-white p-4 transition-colors ${
                  isSelected ? 'border-[#0F5132] ring-1 ring-[#0F5132]/20' : 'border-neutral-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 pb-3">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectOrder(order.id)}
                      aria-label={`Select order #${order.order_number}`}
                      className="mt-1 h-4 w-4 rounded border-neutral-300 accent-[#0F5132]"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-bold text-neutral-900">
                          #{order.order_number}
                        </span>
                        <StatusLabel status={order.status} />
                        {order.status === OrderStatus.PENDING && queuePositionMap.get(order.id) && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-display text-[11px] font-bold text-amber-900">
                            Queue #{queuePositionMap.get(order.id)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-medium text-neutral-600">
                        Customer: <span className="font-semibold text-neutral-900">{getCustomerDisplayName(order.user_id, customerLabelMap)}</span>
                      </p>
                    </div>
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
                        <span className="font-display font-semibold tabular-nums">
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
                      <span>
                        Deadline: {formatISTDateTime(order.collection_deadline)}
                        {order.deadline_extended ? ' (+5m extended)' : ''}
                      </span>
                    )}
                    {countdown && (
                      <span className="font-mono font-semibold tabular-nums text-[#0F5132]">
                        Remaining: {countdown.label}
                      </span>
                    )}
                    {order.status === OrderStatus.REJECTED && order.rejection_reason && (
                      <span className="font-medium text-red-700">
                        {order.rejection_reason}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {order.status === OrderStatus.PENDING && (
                      <button
                        type="button"
                        onClick={() => setPendingAction({ type: 'cancel', order })}
                        className="min-h-[36px] rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        CANCEL ORDER
                      </button>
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

                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          type: 'delete',
                          orderIds: [order.id],
                          label: `Order #${order.order_number}`,
                        })
                      }
                      aria-label={`Delete order #${order.order_number}`}
                      title="Delete order"
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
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
                <dt className="text-neutral-500">Customer</dt>
                <dd className="mt-0.5 font-display text-xs font-semibold text-neutral-900">
                  {getCustomerDisplayName(detailOrder.user_id, customerLabelMap)}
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
              {detailOrder.rejection_reason && (
                <div className="col-span-2">
                  <dt className="text-neutral-500">Rejection Reason</dt>
                  <dd className="mt-0.5 font-medium text-red-700">{detailOrder.rejection_reason}</dd>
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
                      <span className="font-display font-semibold tabular-nums">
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
