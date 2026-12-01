import { useEffect, useState } from 'react';
import { Eye, Monitor, Moon, RotateCcw, Smartphone, Store } from 'lucide-react';
import { fetchActiveProducts, fetchStoreStatus } from '../../services/nightbiteApi';
import {
  getStoreConfig,
  type PlaceOrderResult,
  type Product,
  type StoreId,
  type StoreStatus,
} from '../../types/database';
import { getAvailableStock, isStoreCurrentlyOpen } from '../../utils/format';
import { BottomNav, type CustomerTab } from '../customer/BottomNav';
import { CartAndCheckout } from '../customer/CartAndCheckout';
import { CustomerMarketplace } from '../customer/CustomerMarketplace';
import { CustomerOrders } from '../customer/CustomerOrders';
import { StoreClosedView } from '../customer/StoreClosedView';

interface AdminAppPreviewProps {
  adminStore: StoreId;
  adminProducts: Product[];
  adminStoreStatus: StoreStatus;
  serverOffsetMs: number;
}

const MAX_PER_PRODUCT = 5;

export function AdminAppPreview({
  adminStore,
  adminProducts,
  adminStoreStatus,
  serverOffsetMs,
}: AdminAppPreviewProps) {
  const [previewStore, setPreviewStore] = useState<StoreId>(adminStore);
  const [otherProducts, setOtherProducts] = useState<Product[]>([]);
  const [otherStoreStatus, setOtherStoreStatus] = useState<StoreStatus | null>(null);
  const [loadingOtherStore, setLoadingOtherStore] = useState(false);

  const [viewMode, setViewMode] = useState<'open' | 'closed'>('open');
  const [viewportMode, setViewportMode] = useState<'mobile' | 'desktop'>('mobile');
  const [activeTab, setActiveTab] = useState<CustomerTab>('home');
  const [cartInitialStep, setCartInitialStep] = useState<'cart' | 'checkout'>('cart');
  const [searchQuery, setSearchQuery] = useState('');
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});

  useEffect(() => {
    setPreviewStore(adminStore);
  }, [adminStore]);

  useEffect(() => {
    if (previewStore === adminStore) {
      setLoadingOtherStore(false);
      return;
    }

    let cancelled = false;
    setLoadingOtherStore(true);
    void Promise.all([
      fetchActiveProducts(previewStore),
      fetchStoreStatus(previewStore).catch(() => ({
        store_id: previewStore,
        is_open: true,
        closed_message: '',
        pickup_location: getStoreConfig(previewStore).defaultPickupLocation,
        reopen_at: null,
      })),
    ])
      .then(([prods, status]) => {
        if (cancelled) return;
        setOtherProducts(prods);
        setOtherStoreStatus(status);
      })
      .catch(() => {
        if (cancelled) return;
        setOtherProducts([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingOtherStore(false);
      });

    return () => {
      cancelled = true;
    };
  }, [previewStore, adminStore]);

  const activeProducts =
    previewStore === adminStore
      ? adminProducts.filter((p) => p.is_active)
      : otherProducts;

  const activeStoreStatus =
    previewStore === adminStore
      ? adminStoreStatus
      : otherStoreStatus ?? {
          store_id: previewStore,
          is_open: true,
          closed_message: '',
          pickup_location: getStoreConfig(previewStore).defaultPickupLocation,
          reopen_at: null,
        };

  const totalCartItems = Object.values(cartQuantities).reduce((sum, q) => sum + q, 0);
  const liveStoreOpen = isStoreCurrentlyOpen(activeStoreStatus);
  const previewStoreConfig = getStoreConfig(previewStore);

  const handleSelectStore = (nextStore: StoreId) => {
    if (nextStore === previewStore) return;
    setPreviewStore(nextStore);
    setSearchQuery('');
    setCartQuantities({});
    setActiveTab('home');
  };

  const handleIncrementCart = (product: Product) => {
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
    const current = cartQuantities[product.id] ?? 0;
    if (current >= maxAllowed) return;
    setCartQuantities((prev) => ({ ...prev, [product.id]: current + 1 }));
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
  };

  const handleDisabledPlaceOrder = async (): Promise<PlaceOrderResult> => {
    throw new Error('Ordering is disabled in Admin App Preview.');
  };

  const handleResetPreview = () => {
    setCartQuantities({});
    setSearchQuery('');
    setActiveTab('home');
    setCartInitialStep('cart');
    setViewMode('open');
  };

  return (
    <div className="space-y-4">
      {/* Preview Mode Notice & Controls */}
      <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-50 text-[#0F5132]">
              <Eye className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-bold text-neutral-900">
                  Live App Preview ({previewStoreConfig.name})
                </h2>
                <span className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-800">
                  Preview Only · Orders Disabled
                </span>
                {!liveStoreOpen && (
                  <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
                    Live Store Currently Closed
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-neutral-500">
                Test the updated student storefront, prices, images, search, and cart flow without opening the store. No real orders are created here.
              </p>
            </div>
          </div>

          {(totalCartItems > 0 || searchQuery || activeTab !== 'home' || viewMode !== 'open') && (
            <button
              type="button"
              onClick={handleResetPreview}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset Preview</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3">
          {/* Open vs Closed Preview Switch */}
          <div
            className="inline-flex items-center rounded-md border border-neutral-200 bg-neutral-100 p-0.5"
            role="group"
            aria-label="Preview store state"
          >
            <button
              type="button"
              onClick={() => setViewMode('open')}
              className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                viewMode === 'open'
                  ? 'bg-[#0F5132] text-white shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <Store className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Test Open Storefront</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('closed')}
              className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                viewMode === 'closed'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-neutral-600 hover:text-red-700'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Preview Closed Screen</span>
            </button>
          </div>

          {/* Mobile vs Desktop Frame Switch */}
          <div
            className="hidden sm:inline-flex items-center rounded-md border border-neutral-200 bg-neutral-100 p-0.5"
            role="group"
            aria-label="Preview viewport size"
          >
            <button
              type="button"
              onClick={() => setViewportMode('mobile')}
              className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                viewportMode === 'mobile'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mobile</span>
            </button>
            <button
              type="button"
              onClick={() => setViewportMode('desktop')}
              className={`inline-flex h-8 items-center gap-1.5 rounded px-2.5 text-xs font-semibold transition-colors ${
                viewportMode === 'desktop'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Full Width</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sandboxed Customer App Viewport */}
      <div
        className={`relative mx-auto overflow-hidden [transform:translateZ(0)] rounded-2xl border-2 border-neutral-300 bg-white shadow-sm transition-all ${
          viewportMode === 'mobile' ? 'w-full max-w-[390px]' : 'w-full'
        } h-[700px] sm:h-[740px]`}
      >
        <div className="h-full overflow-y-auto [&_.min-h-screen]:min-h-full">
          {viewMode === 'closed' && activeTab !== 'orders' ? (
            <>
              <StoreClosedView
                selectedStore={previewStore}
                onSelectStore={handleSelectStore}
                customerUserId="preview00"
                closedMessage={activeStoreStatus.closed_message}
                reopenAt={activeStoreStatus.reopen_at}
                hasActiveOrder={false}
                onViewOrders={() => setActiveTab('orders')}
              />
              <BottomNav
                activeTab={activeTab}
                cartCount={totalCartItems}
                hasActiveOrder={false}
                onSelectTab={(tab) => {
                  if (tab === 'cart') setCartInitialStep('cart');
                  setActiveTab(tab);
                }}
              />
            </>
          ) : (
            <>
              {activeTab === 'home' && (
                <CustomerMarketplace
                  selectedStore={previewStore}
                  onSelectStore={handleSelectStore}
                  products={activeProducts}
                  loading={previewStore !== adminStore && loadingOtherStore}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  cartQuantities={cartQuantities}
                  totalCartItems={totalCartItems}
                  customerUserId="preview00"
                  onSignOut={() => {}}
                  onIncrementItem={handleIncrementCart}
                  onDecrementItem={handleDecrementCart}
                  onOpenCart={() => {
                    setCartInitialStep('cart');
                    setActiveTab('cart');
                  }}
                  onOpenCheckout={() => {
                    setCartInitialStep('checkout');
                    setActiveTab('cart');
                  }}
                />
              )}

              {activeTab === 'cart' && (
                <CartAndCheckout
                  selectedStore={previewStore}
                  initialStep={cartInitialStep}
                  products={activeProducts}
                  cartQuantities={cartQuantities}
                  isBlocked={false}
                  hasActiveOrder={false}
                  onIncrementItem={handleIncrementCart}
                  onDecrementItem={handleDecrementCart}
                  onContinueShopping={() => setActiveTab('home')}
                  onPlaceOrder={handleDisabledPlaceOrder}
                  onViewMyOrders={() => setActiveTab('orders')}
                  previewMode
                />
              )}

              {activeTab === 'orders' && (
                <CustomerOrders
                  selectedStore={previewStore}
                  orders={[]}
                  queueInfoMap={{}}
                  loading={false}
                  serverOffsetMs={serverOffsetMs}
                  pickupLocation={activeStoreStatus.pickup_location}
                  onExpireOverdue={async () => {}}
                  onExtendDeadline={async () => {}}
                  onCancelOrder={async () => {}}
                  onBrowseSnacks={() => setActiveTab('home')}
                />
              )}

              <BottomNav
                activeTab={activeTab}
                cartCount={totalCartItems}
                hasActiveOrder={false}
                onSelectTab={(tab) => {
                  if (tab === 'cart') setCartInitialStep('cart');
                  setActiveTab(tab);
                }}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
