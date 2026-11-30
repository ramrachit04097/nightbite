import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Boxes,
  ClipboardList,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  Moon,
  Package,
  RefreshCw,
  Store,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getSupabase } from '../../lib/supabase';
import {
  acceptOrderAdmin,
  cancelOrderAdmin,
  confirmCollectionAdmin,
  createProductAdmin,
  DEFAULT_PICKUP_LOCATION,
  deleteOrdersAdmin,
  expireOverdueOrders,
  fetchAllOrdersAdmin,
  fetchAllProductsAdmin,
  fetchCustomersAdmin,
  fetchRevenueResetAtAdmin,
  fetchStoreStatus,
  getServerStatus,
  rejectOrderAdmin,
  resetRevenueAdmin,
  setPickupLocationAdmin,
  setStoreStatusAdmin,
  toggleBlockCustomerAdmin,
  updateProductAdmin,
  updateProductStockAdmin,
  uploadProductImage,
} from '../../services/nightbiteApi';
import {
  OrderStatus,
  type CustomerSummary,
  type Order,
  type Product,
  type StoreStatus,
} from '../../types/database';
import { extractErrorMessage } from '../../utils/format';
import {
  isSoundMuted,
  playNewOrderAdminPing,
  setSoundMuted,
  unlockNotificationAudio,
} from '../../utils/sound';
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

  const [storeStatus, setStoreStatus] = useState<StoreStatus>({
    is_open: true,
    closed_message: '',
    pickup_location: DEFAULT_PICKUP_LOCATION,
  });
  const [storeToggleBusy, setStoreToggleBusy] = useState(false);
  const [storeStatusError, setStoreStatusError] = useState<string | null>(null);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeMessageDraft, setCloseMessageDraft] = useState('');
  const [pickupModalOpen, setPickupModalOpen] = useState(false);
  const [pickupDraft, setPickupDraft] = useState(DEFAULT_PICKUP_LOCATION);
  const [pickupSaving, setPickupSaving] = useState(false);
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted());
  const knownOrderIdsRef = useRef<Set<string> | null>(null);

  const loadOrdersAndProducts = useCallback(async () => {
    try {
      await expireOverdueOrders();
      const [statusData, ordersData, productsData, resetAt, currentStoreStatus] = await Promise.all([
        getServerStatus(),
        fetchAllOrdersAdmin(),
        fetchAllProductsAdmin(),
        fetchRevenueResetAtAdmin(),
        fetchStoreStatus(),
      ]);
      setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());

      if (knownOrderIdsRef.current === null) {
        knownOrderIdsRef.current = new Set(ordersData.map((o) => o.id));
      } else {
        const prevIds = knownOrderIdsRef.current;
        const hasNewPendingOrder = ordersData.some(
          (o) => !prevIds.has(o.id) && o.status === OrderStatus.PENDING,
        );
        knownOrderIdsRef.current = new Set(ordersData.map((o) => o.id));
        if (hasNewPendingOrder) {
          playNewOrderAdminPing();
        }
      }

      setOrders(ordersData);
      setProducts(productsData);
      setRevenueResetAt(resetAt);
      setStoreStatus(currentStoreStatus);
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

  // Supabase Realtime sync + resilient foreground polling fallback for orders, products, users, and app_settings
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
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        () => {
          void loadOrdersAndProducts();
        },
      )
      .subscribe();

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOrdersAndProducts();
      }
    }, 3000);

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

  const handleOpenStore = async () => {
    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(true, '');
      setStoreStatus(updated);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to open store.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const openCloseStoreModal = () => {
    setStoreStatusError(null);
    setCloseMessageDraft(storeStatus.closed_message || '');
    setCloseModalOpen(true);
  };

  const handleConfirmCloseStore = async () => {
    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(false, closeMessageDraft);
      setStoreStatus(updated);
      setCloseModalOpen(false);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to close store.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const openPickupModal = () => {
    setPickupError(null);
    setPickupDraft(storeStatus.pickup_location || DEFAULT_PICKUP_LOCATION);
    setPickupModalOpen(true);
  };

  const handleSavePickupLocation = async () => {
    if (!pickupDraft.trim()) {
      setPickupError('Enter a pickup location.');
      return;
    }
    setPickupError(null);
    setPickupSaving(true);
    try {
      const updated = await setPickupLocationAdmin(pickupDraft);
      setStoreStatus(updated);
      setPickupModalOpen(false);
    } catch (err) {
      setPickupError(extractErrorMessage(err, 'Failed to update pickup location.'));
    } finally {
      setPickupSaving(false);
    }
  };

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
          <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="md:hidden">
                <NightBiteLogo size="sm" />
              </div>
              <h1 className="hidden md:block font-display text-base font-bold text-neutral-900">
                {navItems.find((n) => n.id === section)?.label}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Edit Pickup Location Button */}
              <button
                type="button"
                onClick={openPickupModal}
                title={`Current pickup: ${storeStatus.pickup_location}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 max-w-[200px]"
              >
                <MapPin className="w-3.5 h-3.5 text-[#0F5132] shrink-0" aria-hidden="true" />
                <span className="truncate">{storeStatus.pickup_location}</span>
                <span className="text-[10px] font-semibold text-[#0F5132] shrink-0">Edit</span>
              </button>

              {/* Live Store Open / Store Close Buttons */}
              <div
                className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-100 p-0.5"
                role="group"
                aria-label="Store availability control"
              >
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => void handleOpenStore()}
                  className={`inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                    storeStatus.is_open
                      ? 'bg-[#0F5132] text-white shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  <Store className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Store Open</span>
                </button>
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={openCloseStoreModal}
                  className={`inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                    !storeStatus.is_open
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-neutral-600 hover:text-red-700'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Store Close</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const nextMuted = !soundMuted;
                  setSoundMuted(nextMuted);
                  setSoundMutedState(nextMuted);
                  if (!nextMuted) {
                    unlockNotificationAudio();
                    playNewOrderAdminPing();
                  }
                }}
                aria-label={soundMuted ? 'Unmute order notification sound' : 'Mute order notification sound'}
                title={soundMuted ? 'Order alert sound muted (click to enable)' : 'Order alert sound on'}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-md border transition-colors ${
                  soundMuted
                    ? 'border-neutral-200 bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
                    : 'border-emerald-200 bg-emerald-50/70 text-[#0F5132] hover:bg-emerald-100'
                }`}
              >
                {soundMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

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

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-4">
          {storeStatusError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{storeStatusError}</span>
              </div>
              <button
                type="button"
                onClick={() => setStoreStatusError(null)}
                aria-label="Dismiss error"
                className="text-red-700 hover:text-red-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!storeStatus.is_open && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
              <div className="flex items-start gap-2.5">
                <Moon className="w-4 h-4 shrink-0 mt-0.5 text-red-700" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-red-900">
                    Store is currently CLOSED for students
                  </p>
                  {storeStatus.closed_message && (
                    <p className="mt-0.5 text-red-800">
                      Message shown: &ldquo;{storeStatus.closed_message}&rdquo;
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openCloseStoreModal}
                  className="h-8 rounded-md border border-red-300 bg-white px-3 text-xs font-medium text-red-800 hover:bg-red-100"
                >
                  Edit Message
                </button>
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => void handleOpenStore()}
                  className="h-8 rounded-md bg-[#0F5132] px-3 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
                >
                  Reopen Store
                </button>
              </div>
            </div>
          )}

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

      {/* Store Close Confirmation & Student Message Modal */}
      {closeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-close-title"
        >
          <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="store-close-title" className="font-display text-base font-bold text-neutral-900">
                  Close Store for Students?
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                  Students will immediately see that the store is closed along with the message you enter below.
                </p>
              </div>
              <button
                type="button"
                disabled={storeToggleBusy}
                onClick={() => setCloseModalOpen(false)}
                aria-label="Cancel"
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {storeStatusError && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{storeStatusError}</span>
              </div>
            )}

            <div className="mt-4">
              <label
                htmlFor="store-closed-message"
                className="block text-xs font-medium text-neutral-700"
              >
                Message for students
              </label>
              <textarea
                id="store-closed-message"
                rows={3}
                value={closeMessageDraft}
                onChange={(e) => setCloseMessageDraft(e.target.value)}
                placeholder="Write a message for students (e.g., Closed for tonight, back tomorrow at 10 PM)"
                className="mt-1.5 w-full rounded-md border border-neutral-300 p-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={storeToggleBusy}
                onClick={() => setCloseModalOpen(false)}
                className="min-h-[40px] rounded-md border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={storeToggleBusy}
                onClick={() => void handleConfirmCloseStore()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {storeToggleBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Close</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Pickup Location Modal */}
      {pickupModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pickup-location-title"
        >
          <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="pickup-location-title"
                  className="font-display text-base font-bold text-neutral-900"
                >
                  Edit Pickup Location
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                  Update where students collect their orders. Changes appear live for all users immediately.
                </p>
              </div>
              <button
                type="button"
                disabled={pickupSaving}
                onClick={() => setPickupModalOpen(false)}
                aria-label="Cancel"
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pickupError && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{pickupError}</span>
              </div>
            )}

            <div className="mt-4">
              <label
                htmlFor="pickup-location-input"
                className="block text-xs font-medium text-neutral-700"
              >
                Pickup Location
              </label>
              <input
                id="pickup-location-input"
                type="text"
                value={pickupDraft}
                onChange={(e) => setPickupDraft(e.target.value)}
                placeholder="e.g. Room 204, B-Block Hostel"
                className="mt-1.5 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={pickupSaving}
                onClick={() => setPickupModalOpen(false)}
                className="min-h-[40px] rounded-md border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pickupSaving}
                onClick={() => void handleSavePickupLocation()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-[#0F5132] px-4 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-60"
              >
                {pickupSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Location</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
