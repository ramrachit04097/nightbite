import { OrderStatus, type Order, type Product } from '../../types/database';
import { formatINR, getAvailableStock, getISTDateString } from '../../utils/format';

interface AdminOverviewProps {
  orders: Order[];
  products: Product[];
  serverNowMs: number;
  onGoToOrders: (tab?: string) => void;
  onGoToInventory: () => void;
}

export function AdminOverview({
  orders,
  products,
  serverNowMs,
  onGoToOrders,
  onGoToInventory,
}: AdminOverviewProps) {
  const todayIST = getISTDateString(serverNowMs);

  const todaysOrders = orders.filter((o) => getISTDateString(new Date(o.created_at).getTime()) === todayIST);
  const pendingOrders = orders.filter((o) => o.status === OrderStatus.PENDING);
  const acceptedOrders = orders.filter((o) => o.status === OrderStatus.ACCEPTED);
  const completedOrders = orders.filter((o) => o.status === OrderStatus.COMPLETED);

  const todaysRevenue = todaysOrders
    .filter((o) => o.status === OrderStatus.COMPLETED)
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
    { label: "Today's Revenue", value: formatINR(todaysRevenue) },
  ];

  const stockMetrics = [
    { label: 'Total Inventory', value: String(totalInventory) },
    { label: 'Reserved Stock', value: String(reservedStock) },
    { label: 'Available Stock', value: String(availableStock) },
    { label: 'Low-Stock Products', value: String(lowStockProducts.length), warn: lowStockProducts.length > 0 },
    { label: 'Out-of-Stock Products', value: String(outOfStockProducts.length), danger: outOfStockProducts.length > 0 },
  ];

  return (
    <div className="space-y-6">
      <section aria-labelledby="overview-orders-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="overview-orders-heading" className="font-display text-sm font-semibold text-neutral-900">
            Operations Summary (IST)
          </h2>
          <button
            type="button"
            onClick={() => onGoToOrders('PENDING')}
            className="text-xs font-medium text-[#0F5132] hover:underline"
          >
            Manage Orders →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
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
    </div>
  );
}
