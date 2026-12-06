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
  isStoreOnVacation,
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
import { StoreClosedView } from './components/customer/StoreClosedView';
import {
  StoreTransitionOverlay,
  type StoreTransitionMode,
  type StoreTransitionPhase,
} from './components/customer/StoreTransitionOverlay';
import { VacationScreen } from './components/customer/VacationScreen';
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

  const [transitionMode, setTransitionMode] = useState<StoreTransitionMode>('opening');
  const [transitionPhase, setTransitionPhase] = useState<StoreTransitionPhase>('idle');
  const [transitionStoreId, setTransitionStoreId] = useState<StoreId | null>(null);
  const [homeRevealState, setHomeRevealState] = useState<'idle' | 'hidden' | 'revealing'>('idle');
  const [closedRevealState, setClosedRevealState] = useState<'idle' | 'hidden' | 'revealing'>('idle');
  const [closingUnderneathReady, setClosingUnderneathReady] = useState(false);

  const prevObservedOpenRef = useRef<{
    storeId: StoreId;
    isOpen: boolean;
    onVacation: boolean;
  } | null>(null);
  const storeStatusPendingRef = useRef(false);
  const triggeredReopenKeysRef = useRef<Set<string>>(new Set());
  const triggeredCloseKeysRef = useRef<Set<string>>(new Set());
  const transitionTimersRef = useRef<number[]>([]);

  const clearStoreTransition = useCallback(() => {
    for (const timer of transitionTimersRef.current) {
      window.clearTimeout(timer);
    }
    transitionTimersRef.current = [];
    setTransitionPhase('idle');
    setTransitionStoreId(null);
    setHomeRevealState('idle');
    setClosedRevealState('idle');
    setClosingUnderneathReady(false);
  }, []);

  useEffect(() => () => clearStoreTransition(), [clearStoreTransition]);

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
      storeStatusPendingRef.current = false;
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
      storeStatusPendingRef.current = supabaseReady;
      prevObservedOpenRef.current = null;
      clearStoreTransition();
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
            storeStatusPendingRef.current = false;
            setStoreStatus(nextStatus);
          }
        })
        .catch(() => {
          if (selectedStoreRef.current === nextStore) {
            storeStatusPendingRef.current = false;
          }
        });

      if (customerUserId) {
        void ensureCustomerProfile(nextStore)
          .then(() => loadCustomerData(customerUserId, nextStore))
          .catch(() => loadCustomerData(customerUserId, nextStore));
      }
    },
    [customerUserId, loadCustomerData, supabaseReady, clearStoreTransition],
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
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'store_settings',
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
    if (isStoreOnVacation(storeStatus)) return;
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
    if (isStoreOnVacation(storeStatus)) return;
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
    if (isStoreOnVacation(storeStatus)) return;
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

  const storeOnVacation = isStoreOnVacation(storeStatus);
  const rawStoreIsOpenNow = isStoreCurrentlyOpen(storeStatus, storeClockMs);
  const reopenAtMs =
    !storeStatus.is_open && storeStatus.reopen_at
      ? new Date(storeStatus.reopen_at).getTime()
      : NaN;
  const reopenKeyForStatus =
    !Number.isNaN(reopenAtMs) && storeStatus.reopen_at
      ? `${selectedStore}::open::${storeStatus.reopen_at}`
      : null;
  const isTriggeredPastReopen = Boolean(
    !storeOnVacation &&
      reopenKeyForStatus &&
      reopenAtMs <= storeClockMs + 5000 &&
      triggeredReopenKeysRef.current.has(reopenKeyForStatus),
  );

  const closeAtMs =
    storeStatus.is_open && storeStatus.close_at
      ? new Date(storeStatus.close_at).getTime()
      : NaN;
  const closeKeyForStatus =
    !Number.isNaN(closeAtMs) && storeStatus.close_at
      ? `${selectedStore}::close::${storeStatus.close_at}`
      : null;
  const isTriggeredPastClose = Boolean(
    !storeOnVacation &&
      closeKeyForStatus &&
      closeAtMs <= storeClockMs + 5000 &&
      triggeredCloseKeysRef.current.has(closeKeyForStatus),
  );

  const storeIsOpenNow =
    !storeOnVacation && (rawStoreIsOpenNow || isTriggeredPastReopen) && !isTriggeredPastClose;
  const isCustomerRoute = route === 'customer' && Boolean(customerUserId);

  // Detect CLOSED <-> OPEN transitions and run smooth, unhurried opening/closing sequences once per event
  useEffect(() => {
    if (booting || !isCustomerRoute) {
      prevObservedOpenRef.current = null;
      if (!isCustomerRoute && transitionPhase !== 'idle') {
        clearStoreTransition();
      }
      return;
    }

    if (storeStatusPendingRef.current) {
      return;
    }

    if (storeStatus.store_id && storeStatus.store_id !== selectedStore) {
      return;
    }

    const prev = prevObservedOpenRef.current;
    if (!prev || prev.storeId !== selectedStore) {
      prevObservedOpenRef.current = {
        storeId: selectedStore,
        isOpen: storeIsOpenNow,
        onVacation: storeOnVacation,
      };
      return;
    }

    // Vacation Mode switches directly to/from VacationScreen without triggering closed-screen overlay animations
    if (storeOnVacation || prev.onVacation !== storeOnVacation) {
      prevObservedOpenRef.current = {
        storeId: selectedStore,
        isOpen: storeIsOpenNow,
        onVacation: storeOnVacation,
      };
      if (transitionPhase !== 'idle') {
        clearStoreTransition();
      }
      if (!storeOnVacation && storeIsOpenNow && customerUserId) {
        void refreshProducts(selectedStore);
      }
      return;
    }

    if (prev.isOpen === storeIsOpenNow) {
      return;
    }

    prevObservedOpenRef.current = {
      storeId: selectedStore,
      isOpen: storeIsOpenNow,
      onVacation: storeOnVacation,
    };

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (storeIsOpenNow) {
      // CLOSED -> OPEN
      triggeredCloseKeysRef.current.delete(`${selectedStore}::close::manual`);
      if (closeKeyForStatus && closeAtMs > storeClockMs + 5000) {
        triggeredCloseKeysRef.current.delete(closeKeyForStatus);
      }

      if (activeTab === 'orders') {
        return;
      }

      const eventKey =
        reopenKeyForStatus ??
        `${selectedStore}::open::${storeStatus.updated_at ?? 'manual'}`;

      if (triggeredReopenKeysRef.current.has(eventKey)) {
        return;
      }
      triggeredReopenKeysRef.current.add(eventKey);

      clearStoreTransition();

      if (activeTab !== 'home') {
        setActiveTab('home');
      }

      if (customerUserId) {
        void refreshProducts(selectedStore);
      }

      setTransitionMode('opening');
      setTransitionStoreId(selectedStore);
      setTransitionPhase('entering');
      setHomeRevealState('hidden');
      setClosedRevealState('idle');
      setClosingUnderneathReady(false);

      const enterDuration = prefersReducedMotion ? 1800 : 3200;
      const totalDuration = prefersReducedMotion ? 2200 : 5050;

      const exitTimer = window.setTimeout(() => {
        setTransitionPhase('exiting');
        setHomeRevealState('revealing');
      }, enterDuration);

      const doneTimer = window.setTimeout(() => {
        setTransitionPhase('idle');
        setTransitionStoreId(null);
        setHomeRevealState('idle');
        transitionTimersRef.current = [];
      }, totalDuration);

      transitionTimersRef.current = [exitTimer, doneTimer];
    } else {
      // OPEN -> CLOSED
      triggeredReopenKeysRef.current.delete(`${selectedStore}::open::manual`);
      if (reopenKeyForStatus && reopenAtMs > storeClockMs + 5000) {
        triggeredReopenKeysRef.current.delete(reopenKeyForStatus);
      }

      if (activeTab === 'orders') {
        return;
      }

      const eventKey =
        closeKeyForStatus ??
        `${selectedStore}::close::${storeStatus.updated_at ?? 'manual'}`;

      if (triggeredCloseKeysRef.current.has(eventKey)) {
        return;
      }
      triggeredCloseKeysRef.current.add(eventKey);

      clearStoreTransition();

      setTransitionMode('closing');
      setTransitionStoreId(selectedStore);
      setTransitionPhase('entering');
      setClosingUnderneathReady(false);
      setClosedRevealState('hidden');
      setHomeRevealState('idle');

      const swapDelay = prefersReducedMotion ? 250 : 650;
      const enterDuration = prefersReducedMotion ? 1800 : 3200;
      const totalDuration = prefersReducedMotion ? 2200 : 4850;

      const swapTimer = window.setTimeout(() => {
        setClosingUnderneathReady(true);
        setActiveTab((prevTab) => (prevTab === 'cart' ? 'home' : prevTab));
      }, swapDelay);

      const exitTimer = window.setTimeout(() => {
        setTransitionPhase('exiting');
        setClosedRevealState('revealing');
      }, enterDuration);

      const doneTimer = window.setTimeout(() => {
        setTransitionPhase('idle');
        setTransitionStoreId(null);
        setClosedRevealState('idle');
        setClosingUnderneathReady(false);
        transitionTimersRef.current = [];
      }, totalDuration);

      transitionTimersRef.current = [swapTimer, exitTimer, doneTimer];
    }
  }, [
    booting,
    isCustomerRoute,
    storeStatus.store_id,
    storeStatus.reopen_at,
    storeStatus.close_at,
    storeStatus.updated_at,
    reopenAtMs,
    reopenKeyForStatus,
    closeAtMs,
    closeKeyForStatus,
    storeClockMs,
    selectedStore,
    storeIsOpenNow,
    activeTab,
    transitionPhase,
    customerUserId,
    storeOnVacation,
    refreshProducts,
    clearStoreTransition,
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

  const showVacationView = storeOnVacation && activeTab !== 'orders';

  const showTransitionOverlay =
    !storeOnVacation &&
    transitionPhase !== 'idle' &&
    transitionStoreId === selectedStore &&
    activeTab !== 'orders';

  const showClosedUnderneath =
    !storeOnVacation &&
    activeTab !== 'orders' &&
    ((!storeIsOpenNow && !showTransitionOverlay) ||
      (showTransitionOverlay && transitionMode === 'closing' && closingUnderneathReady));

  const showOpenViews =
    !storeOnVacation && activeTab !== 'orders' && !showClosedUnderneath;

  return (
    <>
      {showVacationView && (
        <VacationScreen
          selectedStore={selectedStore}
          onSelectStore={handleSelectStore}
          customerUserId={customerUserId}
          vacationMessage={storeStatus.vacation_message}
          expectedReturnDate={storeStatus.expected_return_date}
          hasActiveOrder={hasActiveOrder}
          onViewOrders={() => {
            clearStoreTransition();
            setActiveTab('orders');
          }}
        />
      )}

      {showOpenViews && activeTab === 'home' && (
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
          revealState={
            showTransitionOverlay && transitionMode === 'opening'
              ? homeRevealState
              : 'idle'
          }
        />
      )}

      {showOpenViews && activeTab === 'cart' && (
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

      {showClosedUnderneath && (
        <StoreClosedView
          selectedStore={selectedStore}
          onSelectStore={handleSelectStore}
          customerUserId={customerUserId}
          closedMessage={storeStatus.closed_message}
          reopenAt={storeStatus.reopen_at}
          hasActiveOrder={hasActiveOrder}
          onViewOrders={() => {
            clearStoreTransition();
            setActiveTab('orders');
          }}
          revealState={
            showTransitionOverlay && transitionMode === 'closing'
              ? closedRevealState
              : 'idle'
          }
          serverOffsetMs={serverOffsetMs}
        />
      )}

      {showTransitionOverlay && (
        <StoreTransitionOverlay
          mode={transitionMode}
          phase={transitionPhase}
          selectedStore={selectedStore}
          onSelectStore={handleSelectStore}
          reopenAt={storeStatus.reopen_at}
          serverOffsetMs={serverOffsetMs}
        />
      )}

      <BottomNav
        activeTab={activeTab}
        cartCount={totalCartItems}
        hasActiveOrder={hasActiveOrder}
        onSelectTab={(tab) => {
          if (tab === 'cart') setCartInitialStep('cart');
          if (tab === 'orders' && transitionPhase !== 'idle') {
            clearStoreTransition();
          }
          setActiveTab(tab);
        }}
      />
      {pickupPopup}
      <OfflineIndicator />
    </>
  );
}
