import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { OrderStatus, type Order, type Product } from '../../types/database';
import { formatINR, getAvailableStock, getISTDateString } from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';

interface AdminOverviewProps {
  orders: Order[];
  products: Product[];
  serverNowMs: number;
  revenueResetAt: string | null;
  lifetimeRevenue: number | null;
  onResetRevenue: () => Promise<void>;
  onGoToOrders: (tab?: string) => void;
  onGoToInventory: () => void;
}

export function AdminOverview({
  orders,
  products,
  serverNowMs,
  revenueResetAt,
  lifetimeRevenue,
  onResetRevenue,
  onGoToOrders,
  onGoToInventory,
}: AdminOverviewProps) {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const todayIST = getISTDateString(serverNowMs);

  const todaysOrders = orders.filter(
    (o) => getISTDateString(new Date(o.created_at).getTime()) === todayIST,
  );
  const pendingOrders = orders.filter((o) => o.status === OrderStatus.PENDING);
  const acceptedOrders = orders.filter((o) => o.status === OrderStatus.ACCEPTED);
  const completedOrders = orders.filter((o) => o.status === OrderStatus.COMPLETED);

  const allTimeCompletedSum = completedOrders.reduce((sum, o) => sum + Number(o.total_amount), 0);
  const totalRevenue =
    lifetimeRevenue !== null ? Math.max(lifetimeRevenue, allTimeCompletedSum) : allTimeCompletedSum;

  const resetThresholdMs = revenueResetAt ? new Date(revenueResetAt).getTime() : null;
  const revenue = completedOrders
    .filter((o) => {
      if (resetThresholdMs === null || Number.isNaN(resetThresholdMs)) return true;
      const completedTimeMs = new Date(o.collected_at || o.created_at).getTime();
      return completedTimeMs > resetThresholdMs;
    })
    .reduce((sum, o) => sum + Number(o.total_amount), 0);

  const totalInventory = products.reduce((sum, p) => sum + p.total_stock, 0);
  const reservedStock = products.reduce((sum, p) => sum + p.reserved_stock, 0);
  const availableStock = products.reduce(
    (sum, p) => sum + getAvailableStock(p.total_stock, p.reserved_stock),
    0,
  );
  const lowStockProducts = products.filter((p) => {
    const avail = getAvailableStock(p.total_stock, p.reserved_stock);
    return p.is_active && avail > 0 && avail <= 5;
  });
  const outOfStockProducts = products.filter(
    (p) => p.is_active && getAvailableStock(p.total_stock, p.reserved_stock) === 0,
  );

  const orderMetrics = [
    { label: "Today's Orders", value: String(todaysOrders.length) },
    { label: 'Pending Orders', value: String(pendingOrders.length), accent: pendingOrders.length > 0 },
    { label: 'Accepted Orders', value: String(acceptedOrders.length) },
    { label: 'Completed Orders', value: String(completedOrders.length) },
    { label: 'Total Products', value: String(products.length) },
  ];

  const stockMetrics = [
    { label: 'Total Inventory', value: String(totalInventory) },
    { label: 'Reserved Stock', value: String(reservedStock) },
    { label: 'Available Stock', value: String(availableStock) },
    { label: 'Low-Stock Products', value: String(lowStockProducts.length), warn: lowStockProducts.length > 0 },
    { label: 'Out-of-Stock Products', value: String(outOfStockProducts.length), danger: outOfStockProducts.length > 0 },
  ];

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await onResetRevenue();
      setConfirmResetOpen(false);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section aria-labelledby="overview-orders-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="overview-orders-heading" className="font-display text-sm font-semibold text-neutral-900">
            Operations Summary
          </h2>
          <button
            type="button"
            onClick={() => onGoToOrders('PENDING')}
            className="text-xs font-medium text-[#0F5132] hover:underline"
          >
            Manage Orders →
          </button>
        </div>

        {/* Revenue & Total Revenue Cards */}
        <div className="mb-3 grid grid-cols-2 gap-3">
          {/* Resettable Revenue Card */}
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-neutral-500">Revenue</p>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                aria-label="Reset revenue"
                title="Reset Revenue to ₹0"
                className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-900"
              >
                <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#0F5132]">
              {formatINR(revenue)}
            </p>
          </div>

          {/* All-Time Total Revenue Card (never resets) */}
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-neutral-500">Total Revenue</p>
              <span className="text-[10px] font-medium text-neutral-400">All-time</span>
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#0F5132]">
              {formatINR(totalRevenue)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {orderMetrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-neutral-200 bg-white p-4"
            >
              <p className="text-xs text-neutral-500">{m.label}</p>
              <p
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  m.accent ? 'text-amber-700' : 'text-neutral-900'
                }`}
              >
                {m.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="overview-inventory-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="overview-inventory-heading" className="font-display text-sm font-semibold text-neutral-900">
            Inventory Health
          </h2>
          <button
            type="button"
            onClick={onGoToInventory}
            className="text-xs font-medium text-[#0F5132] hover:underline"
          >
            Open Inventory →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {stockMetrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-neutral-200 bg-white p-4"
            >
              <p className="text-xs text-neutral-500">{m.label}</p>
              <p
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  m.danger
                    ? 'text-red-700'
                    : m.warn
                      ? 'text-amber-700'
                      : 'text-neutral-900'
                }`}
              >
                {m.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {(lowStockProducts.length > 0 || outOfStockProducts.length > 0) && (
        <section className="rounded-lg border border-neutral-200 bg-white p-4">
          <h3 className="font-display text-sm font-semibold text-neutral-900">
            Restock Alerts
          </h3>
          <div className="mt-3 divide-y divide-neutral-100">
            {[...outOfStockProducts, ...lowStockProducts].map((p) => {
              const avail = getAvailableStock(p.total_stock, p.reserved_stock);
              return (
                <div key={p.id} className="flex items-center justify-between py-2 text-sm">
                  <div>
                    <span className="font-medium text-neutral-900">{p.name}</span>
                    <span className="ml-2 text-xs text-neutral-500">{p.pack_size}</span>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      avail === 0 ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {avail === 0 ? 'OUT OF STOCK' : `${avail} left`}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset Revenue?"
        description="Revenue will reset to ₹0 and start counting newly completed orders from now. Total Revenue will continue counting all-time revenue without resetting."
        confirmLabel="Reset Revenue"
        tone="danger"
        loading={resetting}
        onConfirm={handleConfirmReset}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
