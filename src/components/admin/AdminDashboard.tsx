import { useCallback, useEffect, useState } from 'react';
import {
  Boxes,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Package,
  RefreshCw,
  Store,
  Users,
} from 'lucide-react';
import { getSupabase } from '../../lib/supabase';
import {
  acceptOrderAdmin,
  cancelOrderAdmin,
  confirmCollectionAdmin,
  createProductAdmin,
  deleteOrdersAdmin,
  expireOverdueOrders,
  fetchAllOrdersAdmin,
  fetchAllProductsAdmin,
  fetchCustomersAdmin,
  fetchRevenueResetAtAdmin,
  getServerStatus,
  rejectOrderAdmin,
  resetRevenueAdmin,
  toggleBlockCustomerAdmin,
  updateProductAdmin,
  updateProductStockAdmin,
  uploadProductImage,
} from '../../services/nightbiteApi';
import type { CustomerSummary, Order, Product } from '../../types/database';
import { NightBiteLogo } from '../NightBiteLogo';
import { AdminCustomersPanel } from './AdminCustomersPanel';
import { AdminInventoryPanel } from './AdminInventoryPanel';
import { AdminOrdersPanel, type AdminOrderTab } from './AdminOrdersPanel';
import { AdminOverview } from './AdminOverview';
import { AdminProductsPanel } from './AdminProductsPanel';

type AdminSection = 'overview' | 'orders' | 'products' | 'inventory' | 'customers';

interface AdminDashboardProps {
  onSignOut: () => Promise<void>;
  onGoToStore: () => void;
}

export function AdminDashboard({ onSignOut, onGoToStore }: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [orderTab, setOrderTab] = useState<AdminOrderTab>('ALL');
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [revenueResetAt, setRevenueResetAt] = useState<string | null>(null);

  const loadOrdersAndProducts = useCallback(async () => {
    try {
      await expireOverdueOrders();
      const [statusData, ordersData, productsData, resetAt] = await Promise.all([
        getServerStatus(),
        fetchAllOrdersAdmin(),
        fetchAllProductsAdmin(),
        fetchRevenueResetAtAdmin(),
      ]);
      setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());
      setOrders(ordersData);
      setProducts(productsData);
      setRevenueResetAt(resetAt);
    } catch {
      // Handled gracefully; admin can manually refresh
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    setLoadingCustomers(true);
    try {
      const list = await fetchCustomersAdmin();
      setCustomers(list);
    } finally {
      setLoadingCustomers(false);
    }
  }, []);

  useEffect(() => {
    void loadOrdersAndProducts();
    void loadCustomers();
  }, [loadOrdersAndProducts, loadCustomers]);

  // Periodic automatic expiration check on active admin dashboard
  useEffect(() => {
    const interval = window.setInterval(() => {
      void expireOverdueOrders().then((expiredCount) => {
        if (expiredCount > 0) {
          void loadOrdersAndProducts();
          void loadCustomers();
        }
      });
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loadOrdersAndProducts, loadCustomers]);

  // Supabase Realtime sync + resilient foreground polling fallback for orders, products, and users
  useEffect(() => {
    const client = getSupabase();
    if (!client) return;
    const channel = client
      .channel('nightbite-admin-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        () => {
          void loadOrdersAndProducts();
          void loadCustomers();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => {
          void loadOrdersAndProducts();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          void loadCustomers();
        },
      )
      .subscribe();

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOrdersAndProducts();
      }
    }, 6000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadOrdersAndProducts();
        void loadCustomers();
      }
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      window.clearInterval(pollInterval);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      void client.removeChannel(channel);
    };
  }, [loadOrdersAndProducts, loadCustomers]);

  const navItems: { id: AdminSection; label: string; Icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', Icon: ClipboardList },
    { id: 'products', label: 'Products', Icon: Package },
    { id: 'inventory', label: 'Inventory', Icon: Boxes },
    { id: 'customers', label: 'Customers', Icon: Users },
  ];

  const pendingCount = orders.filter((o) => o.status === 'PENDING').length;

  return (
    <div className="min-h-screen bg-neutral-50 flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:border-r md:border-neutral-200 md:bg-white md:shrink-0">
        <div className="flex h-14 items-center border-b border-neutral-200 px-5">
          <NightBiteLogo size="sm" />
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Admin navigation">
          {navItems.map(({ id, label, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#0F5132] text-white'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </span>
                {id === 'orders' && pendingCount > 0 && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-emerald-200' : 'text-amber-700'
                    }`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-neutral-200 p-3 space-y-1">
          <button
            type="button"
            onClick={onGoToStore}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
          >
            <Store className="w-4 h-4" />
            <span>Customer Storefront</span>
          </button>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
          <div className="flex h-14 items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="md:hidden">
                <NightBiteLogo size="sm" />
              </div>
              <h1 className="hidden md:block font-display text-base font-bold text-neutral-900">
                {navItems.find((n) => n.id === section)?.label}
              </h1>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void loadOrdersAndProducts();
                  void loadCustomers();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="md:hidden inline-flex h-9 items-center gap-1 rounded-md border border-neutral-200 bg-white px-3 text-xs font-medium text-red-700"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>

          {/* Mobile Section Navigation */}
          <div className="flex overflow-x-auto border-t border-neutral-100 px-2 md:hidden">
            {navItems.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-medium ${
                  section === id
                    ? 'border-[#0F5132] text-[#0F5132]'
                    : 'border-transparent text-neutral-500'
                }`}
              >
                {label}
                {id === 'orders' && pendingCount > 0 ? ` (${pendingCount})` : ''}
              </button>
            ))}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-24 rounded-lg border border-neutral-200 bg-white animate-pulse" />
              <div className="h-64 rounded-lg border border-neutral-200 bg-white animate-pulse" />
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <AdminOverview
                  orders={orders}
                  products={products}
                  serverNowMs={Date.now() + serverOffsetMs}
                  revenueResetAt={revenueResetAt}
                  onResetRevenue={async () => {
                    const nextResetAt = await resetRevenueAdmin();
                    setRevenueResetAt(nextResetAt);
                  }}
                  onGoToOrders={(tab) => {
                    if (tab) setOrderTab(tab as AdminOrderTab);
                    setSection('orders');
                  }}
                  onGoToInventory={() => setSection('inventory')}
                />
              )}

              {section === 'orders' && (
                <AdminOrdersPanel
                  orders={orders}
                  activeTab={orderTab}
                  serverOffsetMs={serverOffsetMs}
                  onTabChange={setOrderTab}
                  onAcceptOrder={async (orderId) => {
                    await acceptOrderAdmin(orderId);
                    await loadOrdersAndProducts();
                  }}
                  onRejectOrder={async (orderId) => {
                    await rejectOrderAdmin(orderId);
                    await loadOrdersAndProducts();
                  }}
                  onConfirmCollection={async (orderId) => {
                    await confirmCollectionAdmin(orderId);
                    await loadOrdersAndProducts();
                    await loadCustomers();
                  }}
                  onCancelOrder={async (orderId) => {
                    await cancelOrderAdmin(orderId);
                    await loadOrdersAndProducts();
                    await loadCustomers();
                  }}
                  onDeleteOrders={async (orderIds) => {
                    await deleteOrdersAdmin(orderIds);
                    await loadOrdersAndProducts();
                    await loadCustomers();
                  }}
                />
              )}

              {section === 'products' && (
                <AdminProductsPanel
                  products={products}
                  onCreateProduct={async (payload) => {
                    await createProductAdmin(payload);
                    await loadOrdersAndProducts();
                  }}
                  onUpdateProduct={async (productId, payload) => {
                    await updateProductAdmin(productId, payload);
                    await loadOrdersAndProducts();
                  }}
                  onUploadImage={uploadProductImage}
                />
              )}

              {section === 'inventory' && (
                <AdminInventoryPanel
                  products={products}
                  onUpdateStock={async (productId, opts) => {
                    await updateProductStockAdmin(productId, opts);
                    await loadOrdersAndProducts();
                  }}
                />
              )}

              {section === 'customers' && (
                <AdminCustomersPanel
                  customers={customers}
                  loading={loadingCustomers}
                  onToggleBlock={async (userId, block) => {
                    await toggleBlockCustomerAdmin(userId, block);
                    await loadCustomers();
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
