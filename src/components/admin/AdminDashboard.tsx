import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Boxes,
  CalendarClock,
  ClipboardList,
  Clock,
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
  fetchTotalInvestmentAdmin,
  fetchTotalRevenueAdmin,
  fetchInvestmentResetAtAdmin,
  getServerStatus,
  resetInvestmentAdmin,
  resetRevenueAdmin,
  setPickupLocationAdmin,
  setStoreStatusAdmin,
  toggleBlockCustomerAdmin,
  updateProductAdmin,
  updateProductStockAdmin,
  uploadProductImage,
} from '../../services/nightbiteApi';
import {
  getStoreConfig,
  OrderStatus,
  type CustomerSummary,
  type Order,
  type Product,
  type StoreId,
  type StoreStatus,
} from '../../types/database';
import {
  extractErrorMessage,
  formatReopenCountdown,
  formatReopenTime,
  isStoreCurrentlyOpen,
} from '../../utils/format';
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
  adminStore: StoreId;
  onSignOut: () => Promise<void>;
  onGoToStore: () => void;
}

type ReopenMode = 'none' | 'duration' | 'schedule';

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AdminDashboard({ adminStore, onSignOut, onGoToStore }: AdminDashboardProps) {
  const activeStore = getStoreConfig(adminStore);
  const [section, setSection] = useState<AdminSection>('overview');
  const [orderTab, setOrderTab] = useState<AdminOrderTab>('ALL');
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [revenueResetAt, setRevenueResetAt] = useState<string | null>(null);
  const [lifetimeRevenue, setLifetimeRevenue] = useState<number | null>(null);
  const [investmentResetAt, setInvestmentResetAt] = useState<string | null>(null);
  const [lifetimeInvestment, setLifetimeInvestment] = useState<number | null>(null);

  const [storeStatus, setStoreStatus] = useState<StoreStatus>({
    store_id: adminStore,
    is_open: true,
    closed_message: '',
    pickup_location: activeStore.defaultPickupLocation,
    reopen_at: null,
  });
  const [storeClockMs, setStoreClockMs] = useState(() => Date.now());
  const [storeToggleBusy, setStoreToggleBusy] = useState(false);
  const [storeStatusError, setStoreStatusError] = useState<string | null>(null);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeMessageDraft, setCloseMessageDraft] = useState('');
  const [reopenMode, setReopenMode] = useState<ReopenMode>('none');
  const [timerHours, setTimerHours] = useState('0');
  const [timerMinutes, setTimerMinutes] = useState('30');
  const [scheduledDateTime, setScheduledDateTime] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000)),
  );
  const [scheduleCloseModalOpen, setScheduleCloseModalOpen] = useState(false);
  const [closeScheduleMode, setCloseScheduleMode] = useState<'duration' | 'schedule'>('duration');
  const [closeTimerHours, setCloseTimerHours] = useState('1');
  const [closeTimerMinutes, setCloseTimerMinutes] = useState('0');
  const [scheduledCloseDateTime, setScheduledCloseDateTime] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000)),
  );
  const [closeNoticeMessage, setCloseNoticeMessage] = useState('');
  const [pickupModalOpen, setPickupModalOpen] = useState(false);
  const [pickupDraft, setPickupDraft] = useState(DEFAULT_PICKUP_LOCATION);
  const [pickupSaving, setPickupSaving] = useState(false);
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted());
  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const autoReopenTriggeredForRef = useRef<string | null>(null);

  const loadOrdersAndProducts = useCallback(async () => {
    try {
      await expireOverdueOrders();
      const [statusData, ordersData, productsData, resetAt, totalRev, invResetAt, totalInv, currentStoreStatus] =
        await Promise.all([
          getServerStatus(adminStore),
          fetchAllOrdersAdmin(adminStore),
          fetchAllProductsAdmin(adminStore),
          fetchRevenueResetAtAdmin(adminStore),
          fetchTotalRevenueAdmin(),
          fetchInvestmentResetAtAdmin(adminStore),
          fetchTotalInvestmentAdmin(),
          fetchStoreStatus(adminStore),
        ]);
      setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());

      if (knownOrderIdsRef.current === null) {
        knownOrderIdsRef.current = new Set(ordersData.map((o) => o.id));
      } else {
        const prevIds = knownOrderIdsRef.current;
        const hasNewOrder = ordersData.some(
          (o) =>
            !prevIds.has(o.id) &&
            (o.status === OrderStatus.ACCEPTED || o.status === OrderStatus.PENDING),
        );
        knownOrderIdsRef.current = new Set(ordersData.map((o) => o.id));
        if (hasNewOrder) {
          playNewOrderAdminPing();
        }
      }

      setOrders(ordersData);
      setProducts(productsData);
      setRevenueResetAt(resetAt);
      setLifetimeRevenue(totalRev);
      setInvestmentResetAt(invResetAt);
      setLifetimeInvestment(totalInv);
      setStoreStatus(currentStoreStatus);
    } catch {
      // Handled gracefully; admin can manually refresh
    } finally {
      setLoading(false);
    }
  }, [adminStore]);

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
      .channel(`nightbite-admin-${adminStore}-realtime`)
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
        { event: '*', schema: 'public', table: 'store_customers' },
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
  }, [adminStore, loadOrdersAndProducts, loadCustomers]);

  // Live 1-second timer tick + auto-reopen persistence when scheduled time arrives
  useEffect(() => {
    if (storeStatus.is_open || !storeStatus.reopen_at) return;
    setStoreClockMs(Date.now());

    const timer = window.setInterval(() => {
      const now = Date.now();
      setStoreClockMs(now);

      if (
        storeStatus.reopen_at &&
        new Date(storeStatus.reopen_at).getTime() <= now &&
        autoReopenTriggeredForRef.current !== storeStatus.reopen_at
      ) {
        autoReopenTriggeredForRef.current = storeStatus.reopen_at;
        void setStoreStatusAdmin(adminStore, true, '', null)
          .then((updated) => setStoreStatus(updated))
          .catch(() => {
            autoReopenTriggeredForRef.current = null;
          });
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [adminStore, storeStatus.is_open, storeStatus.reopen_at]);

  const handleOpenStore = async () => {
    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(adminStore, true, '', null);
      setStoreStatus(updated);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to open store.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const openCloseStoreModal = (preferredMode?: ReopenMode) => {
    setStoreStatusError(null);
    setCloseMessageDraft(storeStatus.closed_message || '');

    const existingReopenMs = storeStatus.reopen_at
      ? new Date(storeStatus.reopen_at).getTime()
      : NaN;
    const hasFutureReopen = !Number.isNaN(existingReopenMs) && existingReopenMs > Date.now();

    if (preferredMode) {
      setReopenMode(preferredMode);
    } else if (hasFutureReopen) {
      setReopenMode('schedule');
    } else {
      setReopenMode('none');
    }

    if (hasFutureReopen) {
      const remainingMins = Math.max(1, Math.ceil((existingReopenMs - Date.now()) / 60000));
      setTimerHours(String(Math.floor(remainingMins / 60)));
      setTimerMinutes(String(remainingMins % 60));
      setScheduledDateTime(toLocalDateTimeInputValue(new Date(existingReopenMs)));
    } else {
      setTimerHours('0');
      setTimerMinutes('30');
      setScheduledDateTime(toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000)));
    }

    setCloseModalOpen(true);
  };

  const computeDraftReopenIso = (): { iso: string | null; error?: string } => {
    if (reopenMode === 'none') {
      return { iso: null };
    }
    if (reopenMode === 'duration') {
      const hrs = Math.max(0, Number.parseInt(timerHours || '0', 10) || 0);
      const mins = Math.max(0, Number.parseInt(timerMinutes || '0', 10) || 0);
      const totalMins = hrs * 60 + mins;
      if (totalMins <= 0) {
        return { iso: null, error: 'Enter at least 1 minute for the opening timer.' };
      }
      return { iso: new Date(Date.now() + totalMins * 60_000).toISOString() };
    }
    if (!scheduledDateTime) {
      return { iso: null, error: 'Select a date and time for store opening.' };
    }
    const parsed = new Date(scheduledDateTime);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      return { iso: null, error: 'Scheduled opening date and time must be in the future.' };
    }
    return { iso: parsed.toISOString() };
  };

  const handleConfirmCloseStore = async () => {
    const { iso, error: validationError } = computeDraftReopenIso();
    if (validationError) {
      setStoreStatusError(validationError);
      return;
    }

    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(adminStore, false, closeMessageDraft, iso);
      autoReopenTriggeredForRef.current = null;
      setStoreStatus(updated);
      setCloseModalOpen(false);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to close store.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const openScheduleCloseModal = () => {
    setStoreStatusError(null);
    setCloseNoticeMessage(storeStatus.closed_message || '');
    setCloseScheduleMode('duration');
    setCloseTimerHours('1');
    setCloseTimerMinutes('0');
    setScheduledCloseDateTime(toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000)));
    setScheduleCloseModalOpen(true);
  };

  const computeDraftCloseIso = (): { iso: string | null; error?: string } => {
    if (closeScheduleMode === 'duration') {
      const hrs = Math.max(0, Number.parseInt(closeTimerHours || '0', 10) || 0);
      const mins = Math.max(0, Number.parseInt(closeTimerMinutes || '0', 10) || 0);
      const totalMins = hrs * 60 + mins;
      if (totalMins <= 0) {
        return { iso: null, error: 'Enter at least 1 minute for the closing timer.' };
      }
      return { iso: new Date(Date.now() + totalMins * 60_000).toISOString() };
    }
    if (!scheduledCloseDateTime) {
      return { iso: null, error: 'Select a date and time for store closing.' };
    }
    const parsed = new Date(scheduledCloseDateTime);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      return { iso: null, error: 'Scheduled closing date and time must be in the future.' };
    }
    return { iso: parsed.toISOString() };
  };

  const handleConfirmScheduleClose = async () => {
    const { iso, error: validationError } = computeDraftCloseIso();
    if (validationError) {
      setStoreStatusError(validationError);
      return;
    }

    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(
        adminStore,
        true,
        closeNoticeMessage,
        storeStatus.reopen_at,
        iso,
      );
      setStoreStatus(updated);
      setScheduleCloseModalOpen(false);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to schedule store close.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const handleCancelScheduledClose = async () => {
    setStoreStatusError(null);
    setStoreToggleBusy(true);
    try {
      const updated = await setStoreStatusAdmin(
        adminStore,
        true,
        '',
        storeStatus.reopen_at,
        null,
      );
      setStoreStatus(updated);
    } catch (err) {
      setStoreStatusError(extractErrorMessage(err, 'Failed to cancel scheduled close.'));
    } finally {
      setStoreToggleBusy(false);
    }
  };

  const openPickupModal = () => {
    setPickupError(null);
    setPickupDraft(storeStatus.pickup_location || activeStore.defaultPickupLocation || DEFAULT_PICKUP_LOCATION);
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
      const updated = await setPickupLocationAdmin(adminStore, pickupDraft);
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

  const pendingCount = orders.filter(
    (o) => o.status === OrderStatus.ACCEPTED || o.status === OrderStatus.PENDING,
  ).length;

  return (
    <div className="min-h-screen bg-neutral-50 flex flex-col md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:border-r md:border-neutral-200 md:bg-white md:shrink-0">
        <div className="flex h-14 items-center justify-between border-b border-neutral-200 px-4">
          <NightBiteLogo size="sm" />
          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0F5132]">
            {activeStore.name}
          </span>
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
            <div className="flex items-center gap-2.5">
              <div className="md:hidden flex items-center gap-2">
                <NightBiteLogo size="sm" />
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0F5132]">
                  {activeStore.name}
                </span>
              </div>
              <h1 className="hidden md:block font-display text-base font-bold text-neutral-900">
                {activeStore.name} · {navItems.find((n) => n.id === section)?.label}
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

              {/* Live Store Open / Store Close / Schedule Open Buttons */}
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
                    isStoreCurrentlyOpen(storeStatus, storeClockMs)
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
                  onClick={() => openCloseStoreModal('duration')}
                  className={`inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                    !isStoreCurrentlyOpen(storeStatus, storeClockMs)
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-neutral-600 hover:text-red-700'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Store Close</span>
                </button>
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => openCloseStoreModal('schedule')}
                  className="inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs font-semibold text-neutral-700 hover:bg-white hover:text-[#0F5132] transition-colors disabled:opacity-60"
                  title="Schedule opening date and time"
                >
                  <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Schedule Open</span>
                </button>
                <button
                  type="button"
                  disabled={storeToggleBusy || !isStoreCurrentlyOpen(storeStatus, storeClockMs)}
                  onClick={() => openScheduleCloseModal()}
                  className={`inline-flex h-8 items-center gap-1 rounded px-2.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    storeStatus.close_at
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-neutral-700 hover:bg-white hover:text-amber-700'
                  }`}
                  title="Schedule store closure time"
                >
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Schedule Close</span>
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

          {isStoreCurrentlyOpen(storeStatus, storeClockMs) && storeStatus.close_at && (() => {
            const closeTimeMs = new Date(storeStatus.close_at).getTime();
            const countdown = formatReopenCountdown(storeStatus.close_at, storeClockMs);
            const timeLabel = formatReopenTime(storeStatus.close_at, storeClockMs);
            if (!Number.isNaN(closeTimeMs) && closeTimeMs > storeClockMs && countdown && !countdown.isDone) {
              return (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <div className="flex items-start gap-2.5">
                    <Clock className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-amber-950">
                        Store scheduled to automatically close at <strong>{timeLabel?.dateTimeLabel}</strong>
                      </p>
                      <p className="mt-0.5 text-amber-900">
                        Time remaining: <span className="font-display font-bold tabular-nums">{countdown.label}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={storeToggleBusy}
                      onClick={() => void handleCancelScheduledClose()}
                      className="h-8 rounded-md border border-amber-300 bg-white px-3 text-xs font-medium text-amber-900 hover:bg-amber-100"
                    >
                      Cancel Scheduled Close
                    </button>
                  </div>
                </div>
              );
            }
            return null;
          })()}

          {!isStoreCurrentlyOpen(storeStatus, storeClockMs) && (() => {
            const adminCountdown = storeStatus.reopen_at
              ? formatReopenCountdown(storeStatus.reopen_at, storeClockMs)
              : null;
            const adminReopenTime = storeStatus.reopen_at
              ? formatReopenTime(storeStatus.reopen_at, storeClockMs)
              : null;
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
                <div className="flex items-start gap-2.5">
                  <Moon className="w-4 h-4 shrink-0 mt-0.5 text-red-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-red-900">
                      Store is currently CLOSED for students
                    </p>
                    {adminReopenTime && adminCountdown && !adminCountdown.isDone && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-red-800">
                        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Opens at <strong>{adminReopenTime.dateTimeLabel}</strong> (
                          <span className="font-display font-bold tabular-nums">
                            {adminCountdown.label}
                          </span>{' '}
                          left)
                        </span>
                      </p>
                    )}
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
                    onClick={() => openCloseStoreModal()}
                    className="h-8 rounded-md border border-red-300 bg-white px-3 text-xs font-medium text-red-800 hover:bg-red-100"
                  >
                    Edit Timer &amp; Message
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
            );
          })()}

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
                  lifetimeRevenue={lifetimeRevenue}
                  investmentResetAt={investmentResetAt}
                  lifetimeInvestment={lifetimeInvestment}
                  onResetRevenue={async () => {
                    const nextResetAt = await resetRevenueAdmin(adminStore);
                    setRevenueResetAt(nextResetAt);
                  }}
                  onResetInvestment={async () => {
                    const nextResetAt = await resetInvestmentAdmin(adminStore);
                    setInvestmentResetAt(nextResetAt);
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
                    await createProductAdmin(adminStore, payload);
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

      {/* Store Close / Opening Timer / Schedule Open Modal */}
      {closeModalOpen && (() => {
        const preview = computeDraftReopenIso();
        const previewTime = preview.iso ? formatReopenTime(preview.iso) : null;
        const previewCountdown = preview.iso ? formatReopenCountdown(preview.iso) : null;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="store-close-title"
          >
            <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="store-close-title" className="font-display text-base font-bold text-neutral-900">
                    {reopenMode === 'schedule'
                      ? 'Schedule Store Opening'
                      : 'Close Store & Set Opening Timer'}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                    Students will see that the store is closed along with the countdown timer, opening time, and message below.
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

              {/* Reopen Mode Tabs */}
              <div className="mt-4">
                <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                  When will the store open?
                </span>
                <div className="grid grid-cols-3 gap-1.5 rounded-md border border-neutral-200 bg-neutral-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStoreStatusError(null);
                      setReopenMode('duration');
                    }}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      reopenMode === 'duration'
                        ? 'bg-white text-[#0F5132] shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    Timer (Hr/Min)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreStatusError(null);
                      setReopenMode('schedule');
                    }}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      reopenMode === 'schedule'
                        ? 'bg-white text-[#0F5132] shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    Schedule Time
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreStatusError(null);
                      setReopenMode('none');
                    }}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      reopenMode === 'none'
                        ? 'bg-white text-neutral-900 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    No Timer
                  </button>
                </div>
              </div>

              {reopenMode === 'duration' && (
                <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="timer-hours" className="block text-[11px] font-medium text-neutral-600">
                        Hours
                      </label>
                      <input
                        id="timer-hours"
                        type="number"
                        min={0}
                        max={168}
                        value={timerHours}
                        onChange={(e) => setTimerHours(e.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm font-display font-semibold tabular-nums text-neutral-900 focus:border-[#0F5132] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="timer-minutes" className="block text-[11px] font-medium text-neutral-600">
                        Minutes
                      </label>
                      <input
                        id="timer-minutes"
                        type="number"
                        min={0}
                        max={59}
                        value={timerMinutes}
                        onChange={(e) => setTimerMinutes(e.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm font-display font-semibold tabular-nums text-neutral-900 focus:border-[#0F5132] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: '15m', h: '0', m: '15' },
                      { label: '30m', h: '0', m: '30' },
                      { label: '1h', h: '1', m: '0' },
                      { label: '2h', h: '2', m: '0' },
                      { label: '4h', h: '4', m: '0' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setTimerHours(preset.h);
                          setTimerMinutes(preset.m);
                        }}
                        className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-700 hover:border-[#0F5132] hover:text-[#0F5132]"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {reopenMode === 'schedule' && (
                <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
                  <label
                    htmlFor="schedule-open-datetime"
                    className="block text-[11px] font-medium text-neutral-600"
                  >
                    Opening Date &amp; Time
                  </label>
                  <input
                    id="schedule-open-datetime"
                    type="datetime-local"
                    min={toLocalDateTimeInputValue(new Date())}
                    value={scheduledDateTime}
                    onChange={(e) => setScheduledDateTime(e.target.value)}
                    className="mt-1 h-10 w-full rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-900 focus:border-[#0F5132] focus:outline-none"
                  />
                </div>
              )}

              {previewTime && previewCountdown && !previewCountdown.isDone && (
                <div className="mt-3 flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Clock className="w-3.5 h-3.5 text-[#0F5132]" aria-hidden="true" />
                    <span>Opens {previewTime.dateTimeLabel}</span>
                  </span>
                  <span className="font-display font-bold tabular-nums text-[#0F5132]">
                    {previewCountdown.label}
                  </span>
                </div>
              )}

              <div className="mt-4">
                <label
                  htmlFor="store-closed-message"
                  className="block text-xs font-medium text-neutral-700"
                >
                  Message for students (optional)
                </label>
                <textarea
                  id="store-closed-message"
                  rows={2}
                  value={closeMessageDraft}
                  onChange={(e) => setCloseMessageDraft(e.target.value)}
                  placeholder="Write a message for students (e.g., Restocking snacks, opening soon)"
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
                  <span>{reopenMode === 'none' ? 'Confirm Close' : 'Close & Start Timer'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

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

      {/* Schedule Close Modal */}
      {scheduleCloseModalOpen && (() => {
        const preview = computeDraftCloseIso();
        const previewTime = preview.iso ? formatReopenTime(preview.iso) : null;
        const previewCountdown = preview.iso ? formatReopenCountdown(preview.iso) : null;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="store-schedule-close-title"
          >
            <div className="w-full max-w-md rounded-lg border border-neutral-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="store-schedule-close-title" className="font-display text-base font-bold text-neutral-900">
                    Schedule Store Closure
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-neutral-500">
                    The store will automatically close at the specified time and display your message to students.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => setScheduleCloseModalOpen(false)}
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

              {/* Close Mode Tabs */}
              <div className="mt-4">
                <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                  When should the store close?
                </span>
                <div className="grid grid-cols-2 gap-1.5 rounded-md border border-neutral-200 bg-neutral-100 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStoreStatusError(null);
                      setCloseScheduleMode('duration');
                    }}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      closeScheduleMode === 'duration'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    Countdown (Hr/Min)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStoreStatusError(null);
                      setCloseScheduleMode('schedule');
                    }}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      closeScheduleMode === 'schedule'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    Specific Time
                  </button>
                </div>
              </div>

              {closeScheduleMode === 'duration' && (
                <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="close-timer-hours" className="block text-[11px] font-medium text-neutral-600">
                        Hours From Now
                      </label>
                      <input
                        id="close-timer-hours"
                        type="number"
                        min={0}
                        max={168}
                        value={closeTimerHours}
                        onChange={(e) => setCloseTimerHours(e.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm font-display font-semibold tabular-nums text-neutral-900 focus:border-amber-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="close-timer-minutes" className="block text-[11px] font-medium text-neutral-600">
                        Minutes
                      </label>
                      <input
                        id="close-timer-minutes"
                        type="number"
                        min={0}
                        max={59}
                        value={closeTimerMinutes}
                        onChange={(e) => setCloseTimerMinutes(e.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm font-display font-semibold tabular-nums text-neutral-900 focus:border-amber-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {closeScheduleMode === 'schedule' && (
                <div className="mt-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
                  <label
                    htmlFor="schedule-close-datetime"
                    className="block text-[11px] font-medium text-neutral-600"
                  >
                    Closing Date &amp; Time
                  </label>
                  <input
                    id="schedule-close-datetime"
                    type="datetime-local"
                    min={toLocalDateTimeInputValue(new Date())}
                    value={scheduledCloseDateTime}
                    onChange={(e) => setScheduledCloseDateTime(e.target.value)}
                    className="mt-1 h-10 w-full rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-900 focus:border-amber-600 focus:outline-none"
                  />
                </div>
              )}

              {previewTime && previewCountdown && !previewCountdown.isDone && (
                <div className="mt-3 flex items-center justify-between rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Clock className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                    <span>Closes {previewTime.dateTimeLabel}</span>
                  </span>
                  <span className="font-display font-bold tabular-nums text-amber-800">
                    {previewCountdown.label} left
                  </span>
                </div>
              )}

              <div className="mt-4">
                <label
                  htmlFor="store-close-notice"
                  className="block text-xs font-medium text-neutral-700"
                >
                  Closing notice for students (optional)
                </label>
                <textarea
                  id="store-close-notice"
                  rows={2}
                  value={closeNoticeMessage}
                  onChange={(e) => setCloseNoticeMessage(e.target.value)}
                  placeholder="e.g., Closing soon for the night, grab your snacks!"
                  className="mt-1.5 w-full rounded-md border border-neutral-300 p-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div className="mt-5 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => setScheduleCloseModalOpen(false)}
                  className="min-h-[40px] rounded-md border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={storeToggleBusy}
                  onClick={() => void handleConfirmScheduleClose()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {storeToggleBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Schedule Close</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
