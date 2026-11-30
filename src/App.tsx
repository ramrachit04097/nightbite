import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getSupabase, initSupabase } from './lib/supabase';
import {
  checkIsAdmin,
  DEFAULT_PICKUP_LOCATION,
  ensureCustomerProfile,
  expireOverdueOrders,
  extendOrderDeadlineCustomer,
  fetchActiveProducts,
  fetchCartItems,
  fetchCustomerOrders,
  fetchStoreStatus,
  getServerStatus,
  placeCustomerOrder,
  signInAdmin,
  signInAsGuest,
  signOut,
  upsertCartItem,
} from './services/nightbiteApi';
import {
  OrderStatus,
  type Order,
  type Product,
  type ServerStatus,
  type StoreStatus,
} from './types/database';
import {
  extractErrorMessage,
  getAvailableStock,
  getISTDateString,
  isStoreCurrentlyOpen,
  MIN_CART_ITEMS,
} from './utils/format';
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
import { OfflineIndicator } from './components/OfflineIndicator';

type AppRoute = 'customer' | 'admin-login' | 'admin-dashboard';

function getRouteFromPath(pathname: string): AppRoute {
  if (pathname.startsWith('/admin/login')) return 'admin-login';
  if (pathname.startsWith('/admin')) return 'admin-dashboard';
  return 'customer';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => getRouteFromPath(window.location.pathname));
  const [booting, setBooting] = useState<boolean>(true);
  const [supabaseReady, setSupabaseReady] = useState<boolean>(false);
  const [customerUserId, setCustomerUserId] = useState<string | null>(null);
  const [isAdminSession, setIsAdminSession] = useState<boolean>(false);

  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<CustomerTab>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});
  const [storeStatus, setStoreStatus] = useState<StoreStatus>({
    is_open: true,
    closed_message: '',
    pickup_location: DEFAULT_PICKUP_LOCATION,
    reopen_at: null,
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
        setIsAdminSession(false);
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

  const loadCustomerData = useCallback(async (uid: string) => {
    setLoadingProducts(true);
    setLoadingOrders(true);
    try {
      const [statusData, productsData, ordersData, cartData] = await Promise.all([
        getServerStatus(),
        fetchActiveProducts(),
        fetchCustomerOrders(uid),
        fetchCartItems(uid),
      ]);
      setServerStatus(statusData);
      setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());
      setProducts(productsData);
      prevOrderStatusMapRef.current = new Map(ordersData.map((o) => [o.id, o.status]));
      setOrders(ordersData);
      setCartQuantities(cartData);
    } catch {
      // Handled gracefully; realtime and retries keep data synced
    } finally {
      setLoadingProducts(false);
      setLoadingOrders(false);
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
        const available = getAvailableStock(product.total_stock, product.reserved_stock);
        const clamped = Math.min(qty, Math.min(5, available));
        if (clamped !== qty) changed = true;
        if (clamped > 0) next[productId] = clamped;
      }
      return changed ? next : prev;
    });
  }, []);

  const refreshProducts = useCallback(async () => {
    try {
      const productsData = await fetchActiveProducts();
      syncProductsAndClampCart(productsData);
    } catch {
      // Ignore transient fetch errors
    }
  }, [syncProductsAndClampCart]);

  const refreshCart = useCallback(async (uid: string) => {
    try {
      const cartData = await fetchCartItems(uid);
      setCartQuantities(cartData);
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
    async (uid: string) => {
      try {
        const [statusData, ordersData] = await Promise.all([
          getServerStatus(),
          fetchCustomerOrders(uid),
        ]);
        setServerStatus(statusData);
        setServerOffsetMs(new Date(statusData.server_now).getTime() - Date.now());
        syncCustomerOrdersWithSounds(ordersData);
      } catch {
        // Ignore transient fetch errors
      }
    },
    [syncCustomerOrdersWithSounds],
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

      const [sessionRes, initialStoreStatus] = await Promise.all([
        client.auth.getSession(),
        fetchStoreStatus().catch(() => ({
          is_open: true,
          closed_message: '',
          pickup_location: DEFAULT_PICKUP_LOCATION,
          reopen_at: null,
        })),
      ]);
      setStoreStatus(initialStoreStatus);

      const sessionUser = sessionRes.data.session?.user;
      if (sessionUser) {
        const isAdmin = await checkIsAdmin();
        if (isAdmin) {
          // Never auto-restore an admin session across page loads or direct /admin URL visits
          await client.auth.signOut();
          setIsAdminSession(false);
        } else {
          setIsAdminSession(false);
          await ensureCustomerProfile();
          setCustomerUserId(sessionUser.id);
          await loadCustomerData(sessionUser.id);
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
            setIsAdminSession(false);
            prevOrderStatusMapRef.current = null;
            setOrders([]);
            setCartQuantities({});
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

    const syncStoreStatus = () => {
      void fetchStoreStatus()
        .then((nextStatus) => {
          setStoreStatus(nextStatus);
        })
        .catch(() => {
          // Keep current state on transient failure
        });
    };

    const storeChannel = client
      .channel('nightbite-store-status-live')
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
  }, [supabaseReady, route]);

  // Live 1-second tick when store is closed with a scheduled reopen timer
  useEffect(() => {
    if (storeStatus.is_open || !storeStatus.reopen_at) return;
    setStoreClockMs(Date.now());
    const timer = window.setInterval(() => {
      const now = Date.now();
      setStoreClockMs(now);
      if (storeStatus.reopen_at && new Date(storeStatus.reopen_at).getTime() <= now) {
        void fetchStoreStatus()
          .then((nextStatus) => setStoreStatus(nextStatus))
          .catch(() => {});
        if (customerUserId) {
          void refreshProducts();
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [storeStatus.is_open, storeStatus.reopen_at, customerUserId, refreshProducts]);

  // Customer live updates: Supabase Realtime + resilient foreground polling fallback
  useEffect(() => {
    const client = getSupabase();
    if (!client || !customerUserId || route !== 'customer') return;

    const syncNow = () => {
      void refreshProducts();
      void refreshCustomerOrdersAndStatus(customerUserId);
    };

    const channel = client
      .channel(`nightbite-customer-${customerUserId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => {
          void refreshProducts();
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
          void refreshCart(customerUserId);
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'users',
          filter: `id=eq.${customerUserId}`,
        },
        () => {
          void refreshCustomerOrdersAndStatus(customerUserId);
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
    refreshProducts,
    refreshCart,
    refreshCustomerOrdersAndStatus,
  ]);

  // Detect IST midnight reset while customer stays on the page
  useEffect(() => {
    if (!customerUserId || !serverStatus) return;
    const interval = window.setInterval(() => {
      const currentIst = getISTDateString(Date.now() + serverOffsetMs);
      if (currentIst !== serverStatus.ist_date) {
        void refreshCustomerOrdersAndStatus(customerUserId);
      }
    }, 30000);
    return () => window.clearInterval(interval);
  }, [customerUserId, serverStatus, serverOffsetMs, refreshCustomerOrdersAndStatus]);

  const handleContinueAsGuest = async () => {
    unlockNotificationAudio();
    setGuestError(null);
    setGuestLoading(true);
    try {
      const uid = await signInAsGuest();
      prevOrderStatusMapRef.current = null;
      setIsAdminSession(false);
      setCustomerUserId(uid);
      await loadCustomerData(uid);
      navigate('customer');
    } catch (err) {
      setGuestError(extractErrorMessage(err, 'Could not start guest session.'));
    } finally {
      setGuestLoading(false);
    }
  };

  const handleAdminLogin = async (username: string, password: string) => {
    unlockNotificationAudio();
    await signInAdmin(username, password);
    setIsAdminSession(true);
    setCustomerUserId(null);
    navigate('admin-dashboard');
  };

  const handleAdminSignOut = async () => {
    await signOut();
    setIsAdminSession(false);
    setCustomerUserId(null);
    navigate('customer');
  };

  const handleIncrementCart = (product: Product) => {
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(5, available);
    const current = cartQuantities[product.id] ?? 0;
    if (current >= maxAllowed) return;

    const nextQty = current + 1;
    setCartQuantities((prev) => ({ ...prev, [product.id]: nextQty }));
    void upsertCartItem(product.id, nextQty).catch(() => {
      if (customerUserId) void refreshCart(customerUserId);
    });
  };

  const handleDecrementCart = (productId: string) => {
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

    void upsertCartItem(productId, nextQty).catch(() => {
      if (customerUserId) void refreshCart(customerUserId);
    });
  };

  const handlePlaceOrder = async () => {
    unlockNotificationAudio();
    const items = Object.entries(cartQuantities)
      .filter(([, qty]) => qty > 0)
      .map(([product_id, quantity]) => ({ product_id, quantity }));

    const totalQty = items.reduce((sum, item) => sum + item.quantity, 0);
    if (totalQty < MIN_CART_ITEMS) {
      const needed = MIN_CART_ITEMS - totalQty;
      throw new Error(
        `Minimum order quantity is ${MIN_CART_ITEMS} items. Please add ${needed} more item${needed > 1 ? 's' : ''} to your cart.`,
      );
    }

    const result = await placeCustomerOrder(items);
    playOrderPlacedPing();
    if (prevOrderStatusMapRef.current) {
      prevOrderStatusMapRef.current.set(result.order_id, result.status);
    } else {
      prevOrderStatusMapRef.current = new Map([[result.order_id, result.status]]);
    }

    setCartQuantities({});
    if (customerUserId) {
      await refreshCustomerOrdersAndStatus(customerUserId);
      await refreshProducts();
    }
    return result;
  };

  const handleExpireOverdue = useCallback(async () => {
    try {
      const expired = await expireOverdueOrders();
      if (expired > 0 && customerUserId) {
        await refreshCustomerOrdersAndStatus(customerUserId);
        await refreshProducts();
      }
    } catch {
      // Cron / Edge Function also handles expiration reliably on server
    }
  }, [customerUserId, refreshCustomerOrdersAndStatus, refreshProducts]);

  const handleExtendDeadline = useCallback(
    async (orderId: string) => {
      await extendOrderDeadlineCustomer(orderId);
      if (customerUserId) {
        await refreshCustomerOrdersAndStatus(customerUserId);
      }
    },
    [customerUserId, refreshCustomerOrdersAndStatus],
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

  // Normalize unauthenticated /admin visits to /admin/login
  useEffect(() => {
    if (!booting && route === 'admin-dashboard' && !isAdminSession) {
      if (window.location.pathname !== '/admin/login') {
        window.history.replaceState({}, '', '/admin/login');
      }
      setRoute('admin-login');
    }
  }, [booting, route, isAdminSession]);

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

  if (route === 'admin-dashboard' && isAdminSession) {
    return (
      <>
        <AdminDashboard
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
          storeStatus={storeStatus}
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

  // When store is closed, show live closed screen with timer & admin message (still allow viewing Orders tab)
  const storeIsOpenNow = isStoreCurrentlyOpen(storeStatus, storeClockMs);
  if (!storeIsOpenNow && activeTab !== 'orders') {
    return (
      <>
        <StoreClosedView
          customerUserId={customerUserId}
          closedMessage={storeStatus.closed_message}
          reopenAt={storeStatus.reopen_at}
          hasActiveOrder={hasActiveOrder}
          onViewOrders={() => setActiveTab('orders')}
        />
        <BottomNav
          activeTab={activeTab}
          cartCount={totalCartItems}
          hasActiveOrder={hasActiveOrder}
          onSelectTab={setActiveTab}
        />
        {pickupPopup}
        <OfflineIndicator />
      </>
    );
  }

  return (
    <>
      {activeTab === 'home' && (
        <CustomerMarketplace
          products={products}
          loading={loadingProducts}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          cartQuantities={cartQuantities}
          totalCartItems={totalCartItems}
          customerUserId={customerUserId}
          onSignOut={handleAdminSignOut}
          onIncrementItem={handleIncrementCart}
          onDecrementItem={handleDecrementCart}
          onOpenCart={() => setActiveTab('cart')}
        />
      )}

      {activeTab === 'cart' && (
        <CartAndCheckout
          products={products}
          cartQuantities={cartQuantities}
          isBlocked={Boolean(serverStatus?.is_blocked)}
          hasOrderedToday={Boolean(serverStatus?.has_ordered_today)}
          onIncrementItem={handleIncrementCart}
          onDecrementItem={handleDecrementCart}
          onContinueShopping={() => setActiveTab('home')}
          onPlaceOrder={handlePlaceOrder}
          onViewMyOrders={() => setActiveTab('orders')}
        />
      )}

      {activeTab === 'orders' && (
        <CustomerOrders
          orders={orders}
          loading={loadingOrders}
          serverOffsetMs={serverOffsetMs}
          pickupLocation={storeStatus.pickup_location}
          onExpireOverdue={handleExpireOverdue}
          onExtendDeadline={handleExtendDeadline}
          onBrowseSnacks={() => setActiveTab('home')}
        />
      )}

      <BottomNav
        activeTab={activeTab}
        cartCount={totalCartItems}
        hasActiveOrder={hasActiveOrder}
        onSelectTab={setActiveTab}
      />
      {pickupPopup}
      <OfflineIndicator />
    </>
  );
}
