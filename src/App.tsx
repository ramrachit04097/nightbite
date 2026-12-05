import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { getSupabase, initSupabase } from './lib/supabase';
import {
  cancelOrderCustomer,
  ensureCustomerProfile,
  expireOverdueOrders,
  extendOrderDeadlineCustomer,
  fetchActiveProducts,
  fetchCartItems,
  fetchCustomerOrders,
  fetchCustomerQueueInfo,
  fetchStoreStatus,
  getAdminStore,
  getServerStatus,
  placeCustomerOrder,
  signInAdmin,
  signInAsGuest,
  signOut,
  upsertCartItem,
} from './services/nightbiteApi';
import {
  getStoreConfig,
  isStoreId,
  OrderStatus,
  type Order,
  type Product,
  type QueuePositionInfo,
  type ServerStatus,
  type StoreId,
  type StoreStatus,
} from './types/database';
import {
  extractErrorMessage,
  getAvailableStock,
  getISTDateString,
  isStoreCurrentlyOpen,
} from './utils/format';
import { isComboConfigured } from './utils/combo';
import {
  playOrderConfirmedPing,
  playOrderExpiredPing,
  playOrderPlacedPing,
  playOrderRejectedPing,
  unlockNotificationAudio,
} from './utils/sound';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { AdminLoginScreen } from './components/admin/AdminLoginScreen';
import { BottomNav, type CustomerTab } from './components/customer/BottomNav';
import { CartAndCheckout } from './components/customer/CartAndCheckout';
import { CustomerMarketplace } from './components/customer/CustomerMarketplace';
import { CustomerOrders } from './components/customer/CustomerOrders';
import { GuestWelcomeScreen } from './components/customer/GuestWelcomeScreen';
import { PickupConfirmedModal } from './components/customer/PickupConfirmedModal';
import { StoreClosedView, type StoreOpeningPhase } from './components/customer/StoreClosedView';
import { OfflineIndicator } from './components/OfflineIndicator';

type AppRoute = 'customer' | 'admin-login' | 'admin-dashboard';

const SELECTED_STORE_STORAGE_KEY = 'nightbite_selected_store';

function getInitialStore(): StoreId {
  try {
    const saved = window.localStorage.getItem(SELECTED_STORE_STORAGE_KEY);
    if (isStoreId(saved)) return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'ganga_b';
}

function getRouteFromPath(pathname: string): AppRoute {
  if (pathname.startsWith('/admin/login')) return 'admin-login';
  if (pathname.startsWith('/admin')) return 'admin-dashboard';
  return 'customer';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => getRouteFromPath(window.location.pathname));
  const [booting, setBooting] = useState<boolean>(true);
  const [supabaseReady, setSupabaseReady] = useState<boolean>(false);
  const [selectedStore, setSelectedStore] = useState<StoreId>(() => getInitialStore());
  const [customerUserId, setCustomerUserId] = useState<string | null>(null);
  const [adminStore, setAdminStore] = useState<StoreId | null>(null);

  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<CustomerTab>('home');
  const [cartInitialStep, setCartInitialStep] = useState<'cart' | 'checkout'>('cart');
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [queueInfoMap, setQueueInfoMap] = useState<Record<string, QueuePositionInfo>>({});
  const [loadingOrders, setLoadingOrders] = useState(false);

  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});
  const [comboOptInIds, setComboOptInIds] = useState<Record<string, boolean>>({});
  const [storeStatus, setStoreStatus] = useState<StoreStatus>(() => {
    const initial = getInitialStore();
    return {
      store_id: initial,
      is_open: true,
      closed_message: '',
      pickup_location: getStoreConfig(initial).defaultPickupLocation,
      reopen_at: null,
    };
  });
  const [storeClockMs, setStoreClockMs] = useState(() => Date.now());
  const [dismissedPopupOrderIds, setDismissedPopupOrderIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('nightbite_pickup_popup_seen');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const prevOrderStatusMapRef = useRef<Map<string, OrderStatus> | null>(null);
  const selectedStoreRef = useRef<StoreId>(selectedStore);
  selectedStoreRef.current = selectedStore;

  const [openingPhase, setOpeningPhase] = useState<StoreOpeningPhase>('closed');
  const [openingStoreId, setOpeningStoreId] = useState<StoreId | null>(null);
  const [homeRevealState, setHomeRevealState] = useState<'idle' | 'hidden' | 'revealing'>('idle');
  const wasClosedStoreRef = useRef<StoreId | null>(null);
  const triggeredReopenKeysRef = useRef<Set<string>>(new Set());
  const transitionTimersRef = useRef<number[]>([]);

  const clearOpeningTransition = useCallback(() => {
    for (const timer of transitionTimersRef.current) {
      window.clearTimeout(timer);
    }
    transitionTimersRef.current = [];
    setOpeningPhase('closed');
    setOpeningStoreId(null);
    setHomeRevealState('idle');
  }, []);

  useEffect(() => () => clearOpeningTransition(), [clearOpeningTransition]);

  const isAdminSession = adminStore !== null;

  const navigate = useCallback((nextRoute: AppRoute) => {
    const path =
      nextRoute === 'admin-login'
        ? '/admin/login'
        : nextRoute === 'admin-dashboard'
          ? '/admin'
          : '/';
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(nextRoute);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const nextRoute = getRouteFromPath(window.location.pathname);
      if (nextRoute === 'customer' && isAdminSession) {
        setAdminStore(null);
        void signOut().catch(() => {});
      }
      if (nextRoute === 'admin-dashboard' && !isAdminSession) {
        window.history.replaceState({}, '', '/admin/login');
        setRoute('admin-login');
        return;
      }
      setRoute(nextRoute);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isAdminSession]);

  const loadCustomerData = useCallback(async (uid: string, storeId: StoreId) => {
    setLoadingProducts(true);
    setLoadingOrders(true);
    try {
      const [statusData, productsData, ordersData, queueData, cartData, nextStoreStatus] =
        await Promise.all([
          getServerStatus(storeId),
          fetchActiveProducts(storeId),
          fetchCustomerOrders(uid, storeId),
          fetchCustomerQueueInfo(storeId),
          fetchCartItems(uid, storeId),
          fetchStoreStatus(storeId).catch(() => ({
            store_id: storeId,
            is_open: true,
            closed_message: '',
            pickup_location: getStoreConfig(storeId).defaultPickupLocation,
            reopen_at: null,
          })),
        ]);
      if (selectedStoreRef.current !== storeId) return;
      setServerStatus(statusData);
      setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());
      setProducts(productsData);
      prevOrderStatusMapRef.current = new Map(ordersData.map((o) => [o.id, o.status]));
      setOrders(ordersData);
      setQueueInfoMap(queueData);
      setCartQuantities(cartData.quantities);
      setComboOptInIds(cartData.comboOptIns);
      setStoreStatus(nextStoreStatus);
    } catch {
      // Handled gracefully; realtime and retries keep data synced
    } finally {
      if (selectedStoreRef.current === storeId) {
        setLoadingProducts(false);
        setLoadingOrders(false);
      }
    }
  }, []);

  const syncProductsAndClampCart = useCallback((productsData: Product[]) => {
    setProducts(productsData);
    setCartQuantities((prev) => {
      const productMap = new Map(productsData.map((p) => [p.id, p]));
      let changed = false;
      const next: Record<string, number> = {};
      for (const [productId, qty] of Object.entries(prev)) {
        const product = productMap.get(productId);
        if (!product) continue;
        // Clamp against total_stock (not available) so customers with items in cart can still place into queue
        const clamped = Math.min(qty, Math.min(5, product.total_stock));
        if (clamped !== qty) changed = true;
        if (clamped > 0) next[productId] = clamped;
      }
      return changed ? next : prev;
    });
  }, []);

  const refreshProducts = useCallback(
    async (storeId: StoreId) => {
      try {
        const productsData = await fetchActiveProducts(storeId);
        if (selectedStoreRef.current !== storeId) return;
        syncProductsAndClampCart(productsData);
      } catch {
        // Ignore transient fetch errors
      }
    },
    [syncProductsAndClampCart],
  );

  const refreshCart = useCallback(async (uid: string, storeId: StoreId) => {
    try {
      const cartData = await fetchCartItems(uid, storeId);
      if (selectedStoreRef.current !== storeId) return;
      setCartQuantities(cartData.quantities);
      setComboOptInIds(cartData.comboOptIns);
    } catch {
      // Ignore transient fetch errors
    }
  }, []);

  const syncCustomerOrdersWithSounds = useCallback((ordersData: Order[]) => {
    const prevMap = prevOrderStatusMapRef.current;
    if (prevMap === null) {
      prevOrderStatusMapRef.current = new Map(ordersData.map((o) => [o.id, o.status]));
      setOrders(ordersData);
      return;
    }

    let placed = false;
    let confirmed = false;
    let rejected = false;
    let expired = false;

    for (const order of ordersData) {
      const prevStatus = prevMap.get(order.id);
      if (prevStatus === undefined) {
        if (order.status === OrderStatus.PENDING) {
          placed = true;
        } else if (order.status === OrderStatus.ACCEPTED) {
          confirmed = true;
        } else if (order.status === OrderStatus.REJECTED) {
          rejected = true;
        } else if (order.status === OrderStatus.EXPIRED) {
          expired = true;
        }
      } else if (prevStatus !== order.status) {
        if (order.status === OrderStatus.ACCEPTED) {
          confirmed = true;
        } else if (order.status === OrderStatus.REJECTED) {
          rejected = true;
        } else if (order.status === OrderStatus.EXPIRED) {
          expired = true;
        }
      }
    }

    prevOrderStatusMapRef.current = new Map(ordersData.map((o) => [o.id, o.status]));
    setOrders(ordersData);

    if (confirmed) {
      playOrderConfirmedPing();
    } else if (rejected) {
      playOrderRejectedPing();
    } else if (expired) {
      playOrderExpiredPing();
    } else if (placed) {
      playOrderPlacedPing();
    }
  }, []);

  const refreshCustomerOrdersAndStatus = useCallback(
    async (uid: string, storeId: StoreId) => {
      try {
        const [statusData, ordersData, queueData] = await Promise.all([
          getServerStatus(storeId),
          fetchCustomerOrders(uid, storeId),
          fetchCustomerQueueInfo(storeId),
        ]);
        if (selectedStoreRef.current !== storeId) return;
        setServerStatus(statusData);
        setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());
        setQueueInfoMap(queueData);
        syncCustomerOrdersWithSounds(ordersData);
      } catch {
        // Ignore transient fetch errors
      }
    },
    [syncCustomerOrdersWithSounds],
  );

  const handleSelectStore = useCallback(
    (nextStore: StoreId) => {
      if (nextStore === selectedStoreRef.current) return;
      selectedStoreRef.current = nextStore;
      wasClosedStoreRef.current = null;
      clearOpeningTransition();
      setSelectedStore(nextStore);
      setGuestError(null);
      setSearchQuery('');
      setActiveTab('home');
      prevOrderStatusMapRef.current = null;
      setProducts([]);
      setOrders([]);
      setQueueInfoMap({});
      setCartQuantities({});
      setComboOptInIds({});
      setServerStatus(null);
      setStoreStatus({
        store_id: nextStore,
        is_open: true,
        closed_message: '',
        pickup_location: getStoreConfig(nextStore).defaultPickupLocation,
        reopen_at: null,
      });

      try {
        window.localStorage.setItem(SELECTED_STORE_STORAGE_KEY, nextStore);
      } catch {
        // Ignore storage write errors
      }

      if (!supabaseReady) return;

      void fetchStoreStatus(nextStore)
        .then((nextStatus) => {
          if (selectedStoreRef.current === nextStore) {
            setStoreStatus(nextStatus);
          }
        })
        .catch(() => {});

      if (customerUserId) {
        void ensureCustomerProfile(nextStore)
          .then(() => loadCustomerData(customerUserId, nextStore))
          .catch(() => loadCustomerData(customerUserId, nextStore));
      }
    },
    [customerUserId, loadCustomerData, supabaseReady, clearOpeningTransition],
  );

  const checkAndInitSession = useCallback(async () => {
    try {
      const cfg = await initSupabase();
      setSupabaseReady(cfg.configured);

      const client = getSupabase();
      if (!cfg.configured || !client) {
        setBooting(false);
        return;
      }

      const initialStore = selectedStoreRef.current;
      const [sessionRes, initialStoreStatus] = await Promise.all([
        client.auth.getSession(),
        fetchStoreStatus(initialStore).catch(() => ({
          store_id: initialStore,
          is_open: true,
          closed_message: '',
          pickup_location: getStoreConfig(initialStore).defaultPickupLocation,
          reopen_at: null,
        })),
      ]);
      setStoreStatus(initialStoreStatus);

      const sessionUser = sessionRes.data.session?.user;
      if (sessionUser) {
        const detectedAdminStore = await getAdminStore();
        if (detectedAdminStore) {
          // Never auto-restore an admin session across page loads or direct /admin URL visits
          await client.auth.signOut();
          setAdminStore(null);
        } else {
          setAdminStore(null);
          await ensureCustomerProfile(initialStore);
          setCustomerUserId(sessionUser.id);
          await loadCustomerData(sessionUser.id, initialStore);
        }
      }
    } catch {
      // Ignore startup errors
    } finally {
      setBooting(false);
    }
  }, [loadCustomerData]);

  // Initialize runtime Supabase config & Auth session on boot
  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;

    const runBoot = async () => {
      await checkAndInitSession();
      if (!mounted) return;

      const client = getSupabase();
      if (client) {
        const { data: authSub } = client.auth.onAuthStateChange((_event, session) => {
          if (!mounted) return;
          if (!session?.user) {
            setCustomerUserId(null);
            setAdminStore(null);
            prevOrderStatusMapRef.current = null;
            setOrders([]);
            setQueueInfoMap({});
            setCartQuantities({});
            setComboOptInIds({});
            setServerStatus(null);
          }
        });
        unsubscribe = () => authSub.subscription.unsubscribe();
      }
    };

    void runBoot();

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [checkAndInitSession]);

  // Global live store status sync for ALL visitors (before & after guest login)
  useEffect(() => {
    const client = getSupabase();
    if (!supabaseReady || !client || route !== 'customer') return;

    const activeStoreId = selectedStore;
    const syncStoreStatus = () => {
      void fetchStoreStatus(activeStoreId)
        .then((nextStatus) => {
          if (selectedStoreRef.current === activeStoreId) {
            setStoreStatus(nextStatus);
          }
        })
        .catch(() => {
          // Keep current state on transient failure
        });
    };

    const storeChannel = client
      .channel(`nightbite-store-status-${activeStoreId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_settings',
          filter: 'key=eq.store_status',
        },
        () => {
          syncStoreStatus();
        },
      )
      .subscribe();

    const storePoll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncStoreStatus();
      }
    }, 2500);

    const onStoreFocus = () => {
      if (document.visibilityState === 'visible') {
        syncStoreStatus();
      }
    };

    window.addEventListener('focus', onStoreFocus);
    document.addEventListener('visibilitychange', onStoreFocus);

    return () => {
      window.clearInterval(storePoll);
      window.removeEventListener('focus', onStoreFocus);
      document.removeEventListener('visibilitychange', onStoreFocus);
      void client.removeChannel(storeChannel);
    };
  }, [supabaseReady, route, selectedStore]);

  // Live 1-second tick when store is closed with a reopen timer or open with a scheduled close timer
  useEffect(() => {
    const hasPendingClose = Boolean(storeStatus.is_open && storeStatus.close_at);
    const hasPendingReopen = Boolean(!storeStatus.is_open && storeStatus.reopen_at);
    if (!hasPendingClose && !hasPendingReopen) return;

    setStoreClockMs(Date.now() + serverOffsetMs);
    const activeStoreId = selectedStore;
    let triggeredSync = false;

    const timer = window.setInterval(() => {
      const now = Date.now() + serverOffsetMs;
      setStoreClockMs(now);

      const closeReached =
        storeStatus.is_open &&
        storeStatus.close_at &&
        new Date(storeStatus.close_at).getTime() <= now;
      const reopenReached =
        !storeStatus.is_open &&
        storeStatus.reopen_at &&
        new Date(storeStatus.reopen_at).getTime() <= now;

      if ((closeReached || reopenReached) && !triggeredSync) {
        triggeredSync = true;
        void fetchStoreStatus(activeStoreId)
          .then((nextStatus) => {
            if (selectedStoreRef.current === activeStoreId) {
              setStoreStatus(nextStatus);
            }
          })
          .catch(() => {
            triggeredSync = false;
          });
        if (customerUserId) {
          void refreshProducts(activeStoreId);
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    storeStatus.is_open,
    storeStatus.close_at,
    storeStatus.reopen_at,
    serverOffsetMs,
    customerUserId,
    selectedStore,
    refreshProducts,
  ]);

  // Customer live updates: Supabase Realtime + resilient foreground polling fallback
  useEffect(() => {
    const client = getSupabase();
    if (!client || !customerUserId || route !== 'customer') return;

    const activeStoreId = selectedStore;
    const syncNow = () => {
      void refreshProducts(activeStoreId);
      void refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
    };

    const channel = client
      .channel(`nightbite-customer-${activeStoreId}-${customerUserId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => {
          void refreshProducts(activeStoreId);
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `user_id=eq.${customerUserId}`,
        },
        () => {
          syncNow();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'cart_items',
          filter: `user_id=eq.${customerUserId}`,
        },
        () => {
          void refreshCart(customerUserId, activeStoreId);
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'store_customers',
          filter: `user_id=eq.${customerUserId}`,
        },
        () => {
          void refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
        },
      )
      .subscribe();

    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    }, 3000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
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
  }, [
    customerUserId,
    route,
    selectedStore,
    refreshProducts,
    refreshCart,
    refreshCustomerOrdersAndStatus,
  ]);

  // Detect IST midnight reset while customer stays on the page
  useEffect(() => {
    if (!customerUserId || !serverStatus) return;
    const activeStoreId = selectedStore;
    const interval = window.setInterval(() => {
      const currentIst = getISTDateString(Date.now() + serverOffsetMs);
      if (currentIst !== serverStatus.ist_date) {
        void refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
      }
    }, 30000);
    return () => window.clearInterval(interval);
  }, [customerUserId, serverStatus, serverOffsetMs, selectedStore, refreshCustomerOrdersAndStatus]);

  const handleContinueAsGuest = async () => {
    unlockNotificationAudio();
    setGuestError(null);
    setGuestLoading(true);
    const activeStoreId = selectedStore;
    try {
      const uid = await signInAsGuest(activeStoreId);
      prevOrderStatusMapRef.current = null;
      setAdminStore(null);
      setCustomerUserId(uid);
      await loadCustomerData(uid, activeStoreId);
      navigate('customer');
    } catch (err) {
      setGuestError(extractErrorMessage(err, 'Could not start guest session.'));
    } finally {
      setGuestLoading(false);
    }
  };

  const handleAdminLogin = async (username: string, password: string) => {
    unlockNotificationAudio();
    const assignedStore = await signInAdmin(username, password);
    setSelectedStore(assignedStore);
    try {
      window.localStorage.setItem(SELECTED_STORE_STORAGE_KEY, assignedStore);
    } catch {
      // Ignore storage write errors
    }
    setAdminStore(assignedStore);
    setCustomerUserId(null);
    navigate('admin-dashboard');
  };

  const handleAdminSignOut = async () => {
    await signOut();
    setAdminStore(null);
    setCustomerUserId(null);
    navigate('customer');
  };

  const handleIncrementCart = (product: Product) => {
    const activeStoreId = selectedStore;
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(5, available);
    const current = cartQuantities[product.id] ?? 0;
    if (current >= maxAllowed) return;

    const nextQty = current + 1;
    const isCombo = Boolean(comboOptInIds[product.id]);
    setCartQuantities((prev) => ({ ...prev, [product.id]: nextQty }));
    void upsertCartItem(product.id, nextQty, activeStoreId, isCombo).catch(() => {
      if (customerUserId) void refreshCart(customerUserId, activeStoreId);
    });
  };

  const handleDecrementCart = (productId: string) => {
    const activeStoreId = selectedStore;
    const current = cartQuantities[productId] ?? 0;
    const nextQty = Math.max(0, current - 1);

    setCartQuantities((prev) => {
      if (nextQty <= 0) {
        const next = { ...prev };
        delete next[productId];
        return next;
      }
      return { ...prev, [productId]: nextQty };
    });

    if (nextQty <= 0) {
      setComboOptInIds((prev) => {
        if (!prev[productId]) return prev;
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    }

    const isCombo = nextQty > 0 ? Boolean(comboOptInIds[productId]) : false;
    void upsertCartItem(productId, nextQty, activeStoreId, isCombo).catch(() => {
      if (customerUserId) void refreshCart(customerUserId, activeStoreId);
    });
  };

  const handleAddComboItem = (product: Product) => {
    if (!isComboConfigured(product)) return;
    const activeStoreId = selectedStore;
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(5, available);
    const currentQty = cartQuantities[product.id] ?? 0;
    const alreadyCombo = Boolean(comboOptInIds[product.id]);

    // If user already added this product as regular, mark it as combo; otherwise add 1 unit as combo
    const nextQty = currentQty === 0 ? (maxAllowed > 0 ? 1 : 0) : alreadyCombo ? Math.min(maxAllowed, currentQty + 1) : currentQty;
    if (nextQty <= 0) return;

    setComboOptInIds((prev) => ({ ...prev, [product.id]: true }));
    if (nextQty !== currentQty) {
      setCartQuantities((prev) => ({ ...prev, [product.id]: nextQty }));
    }
    void upsertCartItem(product.id, nextQty, activeStoreId, true).catch(() => {
      if (customerUserId) void refreshCart(customerUserId, activeStoreId);
    });
  };

  const handlePlaceOrder = async () => {
    unlockNotificationAudio();
    const activeStoreId = selectedStore;
    const items = Object.entries(cartQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([product_id, quantity]) => ({
        product_id,
        quantity,
        is_combo: Boolean(comboOptInIds[product_id]),
      }));

    const totalQty = items.reduce((sum, item) => sum + item.quantity, 0);
    if (totalQty < 1) {
      throw new Error('Your cart is empty. Please add an item to place an order.');
    }

    const result = await placeCustomerOrder(items, activeStoreId);
    if (result.status === OrderStatus.ACCEPTED) {
      playOrderConfirmedPing();
    } else {
      playOrderPlacedPing();
    }
    if (prevOrderStatusMapRef.current) {
      prevOrderStatusMapRef.current.set(result.order_id, result.status);
    } else {
      prevOrderStatusMapRef.current = new Map([[result.order_id, result.status]]);
    }

    setCartQuantities({});
    setComboOptInIds({});
    if (customerUserId) {
      await refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
      await refreshProducts(activeStoreId);
    }
    return result;
  };

  const handleExpireOverdue = useCallback(async () => {
    const activeStoreId = selectedStore;
    try {
      const expired = await expireOverdueOrders();
      if (expired > 0 && customerUserId) {
        await refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
        await refreshProducts(activeStoreId);
      }
    } catch {
      // Cron / Edge Function also handles expiration reliably on server
    }
  }, [customerUserId, selectedStore, refreshCustomerOrdersAndStatus, refreshProducts]);

  const handleExtendDeadline = useCallback(
    async (orderId: string) => {
      const activeStoreId = selectedStore;
      await extendOrderDeadlineCustomer(orderId);
      if (customerUserId) {
        await refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
      }
    },
    [customerUserId, selectedStore, refreshCustomerOrdersAndStatus],
  );

  const dismissPickupPopup = useCallback((orderId: string) => {
    setDismissedPopupOrderIds((prev) => {
      if (prev.includes(orderId)) return prev;
      const next = [...prev, orderId].slice(-20);
      try {
        window.localStorage.setItem('nightbite_pickup_popup_seen', JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  const handleCancelOrder = useCallback(
    async (orderId: string) => {
      const activeStoreId = selectedStore;
      await cancelOrderCustomer(orderId);
      dismissPickupPopup(orderId);
      if (customerUserId) {
        await refreshCustomerOrdersAndStatus(customerUserId, activeStoreId);
        await refreshProducts(activeStoreId);
      }
    },
    [customerUserId, selectedStore, dismissPickupPopup, refreshCustomerOrdersAndStatus, refreshProducts],
  );

  // Normalize unauthenticated /admin visits to /admin/login
  useEffect(() => {
    if (!booting && route === 'admin-dashboard' && !isAdminSession) {
      if (window.location.pathname !== '/admin/login') {
        window.history.replaceState({}, '', '/admin/login');
      }
      setRoute('admin-login');
    }
  }, [booting, route, isAdminSession]);

  const rawStoreIsOpenNow = isStoreCurrentlyOpen(storeStatus, storeClockMs);
  const reopenAtMs =
    !storeStatus.is_open && storeStatus.reopen_at
      ? new Date(storeStatus.reopen_at).getTime()
      : NaN;
  const reopenKeyForStatus =
    !Number.isNaN(reopenAtMs) && storeStatus.reopen_at
      ? `${selectedStore}::${storeStatus.reopen_at}`
      : null;
  const isTriggeredPastReopen = Boolean(
    reopenKeyForStatus &&
      reopenAtMs <= storeClockMs + 5000 &&
      triggeredReopenKeysRef.current.has(reopenKeyForStatus),
  );
  const storeIsOpenNow = rawStoreIsOpenNow || isTriggeredPastReopen;
  const isCustomerRoute = route === 'customer' && Boolean(customerUserId);

  // Detect CLOSED -> OPEN transition and run smooth opening sequence once per opening event
  useEffect(() => {
    if (booting || !isCustomerRoute) {
      wasClosedStoreRef.current = null;
      if (!isCustomerRoute && openingPhase !== 'closed') {
        clearOpeningTransition();
      }
      return;
    }

    if (storeStatus.store_id && storeStatus.store_id !== selectedStore) {
      return;
    }

    if (!storeIsOpenNow) {
      triggeredReopenKeysRef.current.delete(`${selectedStore}::manual`);
      if (reopenKeyForStatus && reopenAtMs > storeClockMs + 5000) {
        triggeredReopenKeysRef.current.delete(reopenKeyForStatus);
      }
      if (openingPhase === 'closed' && activeTab !== 'orders') {
        wasClosedStoreRef.current = selectedStore;
      }
      return;
    }

    if (wasClosedStoreRef.current !== selectedStore || openingPhase !== 'closed') {
      return;
    }

    wasClosedStoreRef.current = null;

    if (activeTab === 'orders') {
      return;
    }

    const eventKey =
      reopenKeyForStatus ?? `${selectedStore}::${storeStatus.updated_at ?? 'manual'}`;

    if (triggeredReopenKeysRef.current.has(eventKey)) {
      return;
    }
    triggeredReopenKeysRef.current.add(eventKey);

    if (activeTab !== 'home') {
      setActiveTab('home');
    }

    if (customerUserId) {
      void refreshProducts(selectedStore);
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    setOpeningStoreId(selectedStore);
    setOpeningPhase('entering');
    setHomeRevealState('hidden');

    const enterDuration = prefersReducedMotion ? 750 : 1500;
    const totalDuration = prefersReducedMotion ? 1050 : 2650;

    const exitTimer = window.setTimeout(() => {
      setOpeningPhase('exiting');
      setHomeRevealState('revealing');
    }, enterDuration);

    const doneTimer = window.setTimeout(() => {
      setOpeningPhase('closed');
      setOpeningStoreId(null);
      setHomeRevealState('idle');
      transitionTimersRef.current = [];
    }, totalDuration);

    transitionTimersRef.current = [exitTimer, doneTimer];
  }, [
    booting,
    isCustomerRoute,
    storeStatus.store_id,
    storeStatus.reopen_at,
    storeStatus.updated_at,
    reopenKeyForStatus,
    selectedStore,
    storeIsOpenNow,
    activeTab,
    openingPhase,
    customerUserId,
    refreshProducts,
    clearOpeningTransition,
  ]);

  if (booting) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#0F5132]" aria-label="Loading NightBite" />
      </div>
    );
  }

  // Admin routes
  if (route === 'admin-login' || (route === 'admin-dashboard' && !isAdminSession)) {
    return (
      <>
        <AdminLoginScreen
          isConfigured={supabaseReady}
          onLogin={handleAdminLogin}
          onBackToStore={() => navigate('customer')}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (route === 'admin-dashboard' && adminStore) {
    return (
      <>
        <AdminDashboard
          adminStore={adminStore}
          onSignOut={handleAdminSignOut}
          onGoToStore={() => void handleAdminSignOut()}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Customer Guest Welcome Screen when no customer session is active
  if (!customerUserId) {
    return (
      <>
        <GuestWelcomeScreen
          isConfigured={supabaseReady}
          loading={guestLoading}
          error={guestError}
          onContinueAsGuest={handleContinueAsGuest}
          onOpenAdminLogin={() => navigate('admin-login')}
        />
        <OfflineIndicator />
      </>
    );
  }

  const totalCartItems = Object.values(cartQuantities).reduce((sum, q) => sum + q, 0);
  const hasActiveOrder = orders.some(
    (o) => o.status === OrderStatus.PENDING || o.status === OrderStatus.ACCEPTED,
  );
  const confirmedPickupOrder = orders.find(
    (o) =>
      o.status === OrderStatus.ACCEPTED &&
      Boolean(o.collection_deadline) &&
      !dismissedPopupOrderIds.includes(o.id),
  );

  const pickupPopup = confirmedPickupOrder ? (
    <PickupConfirmedModal
      order={confirmedPickupOrder}
      pickupLocation={storeStatus.pickup_location}
      serverOffsetMs={serverOffsetMs}
      onExtendDeadline={handleExtendDeadline}
      onViewOrder={() => {
        dismissPickupPopup(confirmedPickupOrder.id);
        setActiveTab('orders');
      }}
      onDismiss={() => dismissPickupPopup(confirmedPickupOrder.id)}
    />
  ) : null;

  const showOpeningTransition =
    openingPhase !== 'closed' &&
    openingStoreId === selectedStore &&
    activeTab !== 'orders';
  const isClosedScreenOnly =
    !storeIsOpenNow && activeTab !== 'orders' && !showOpeningTransition;

  return (
    <>
      {!isClosedScreenOnly && activeTab === 'home' && (
        <CustomerMarketplace
          selectedStore={selectedStore}
          onSelectStore={handleSelectStore}
          products={products}
          loading={loadingProducts}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          alertMessage={storeStatus.alert_message}
          alertMessages={storeStatus.alert_messages}
          storeStatus={storeStatus}
          serverOffsetMs={serverOffsetMs}
          cartQuantities={cartQuantities}
          comboOptInIds={comboOptInIds}
          totalCartItems={totalCartItems}
          customerUserId={customerUserId}
          onSignOut={handleAdminSignOut}
          onIncrementItem={handleIncrementCart}
          onDecrementItem={handleDecrementCart}
          onAddComboItem={handleAddComboItem}
          onOpenCart={() => {
            setCartInitialStep('cart');
            setActiveTab('cart');
          }}
          onOpenCheckout={() => {
            setCartInitialStep('checkout');
            setActiveTab('cart');
          }}
          revealState={showOpeningTransition ? homeRevealState : 'idle'}
        />
      )}

      {!isClosedScreenOnly && activeTab === 'cart' && (
        <CartAndCheckout
          selectedStore={selectedStore}
          initialStep={cartInitialStep}
          products={products}
          cartQuantities={cartQuantities}
          comboOptInIds={comboOptInIds}
          isBlocked={Boolean(serverStatus?.is_blocked)}
          hasActiveOrder={hasActiveOrder || Boolean(serverStatus?.has_active_order)}
          storeStatus={storeStatus}
          serverOffsetMs={serverOffsetMs}
          onIncrementItem={handleIncrementCart}
          onDecrementItem={handleDecrementCart}
          onAddComboItem={handleAddComboItem}
          onContinueShopping={() => setActiveTab('home')}
          onPlaceOrder={handlePlaceOrder}
          onViewMyOrders={() => setActiveTab('orders')}
        />
      )}

      {activeTab === 'orders' && (
        <CustomerOrders
          selectedStore={selectedStore}
          orders={orders}
          queueInfoMap={queueInfoMap}
          loading={loadingOrders}
          serverOffsetMs={serverOffsetMs}
          pickupLocation={storeStatus.pickup_location}
          storeStatus={storeStatus}
          onExpireOverdue={handleExpireOverdue}
          onExtendDeadline={handleExtendDeadline}
          onCancelOrder={handleCancelOrder}
          onBrowseSnacks={() => setActiveTab('home')}
        />
      )}

      {(isClosedScreenOnly || showOpeningTransition) && (
        <StoreClosedView
          selectedStore={selectedStore}
          onSelectStore={handleSelectStore}
          customerUserId={customerUserId}
          closedMessage={storeStatus.closed_message}
          reopenAt={storeStatus.reopen_at}
          hasActiveOrder={hasActiveOrder}
          onViewOrders={() => {
            clearOpeningTransition();
            setActiveTab('orders');
          }}
          openingPhase={showOpeningTransition ? openingPhase : 'closed'}
          serverOffsetMs={serverOffsetMs}
        />
      )}

      <BottomNav
        activeTab={activeTab}
        cartCount={totalCartItems}
        hasActiveOrder={hasActiveOrder}
        onSelectTab={(tab) => {
          if (tab === 'cart') setCartInitialStep('cart');
          if (tab === 'orders' && openingPhase !== 'closed') {
            clearOpeningTransition();
          }
          setActiveTab(tab);
        }}
      />
      {pickupPopup}
      <OfflineIndicator />
    </>
  );
}
