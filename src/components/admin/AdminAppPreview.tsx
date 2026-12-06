import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, Moon, Palmtree, RotateCcw, Store } from 'lucide-react';
import { fetchActiveProducts, fetchStoreStatus } from '../../services/nightbiteApi';
import {
  getStoreConfig,
  type PlaceOrderResult,
  type Product,
  type StoreId,
  type StoreStatus,
} from '../../types/database';
import { getAvailableStock, isStoreCurrentlyOpen } from '../../utils/format';
import { isComboConfigured } from '../../utils/combo';
import { BottomNav, type CustomerTab } from '../customer/BottomNav';
import { CartAndCheckout } from '../customer/CartAndCheckout';
import { CustomerMarketplace } from '../customer/CustomerMarketplace';
import { CustomerOrders } from '../customer/CustomerOrders';
import { StoreClosedView } from '../customer/StoreClosedView';
import { VacationScreen } from '../customer/VacationScreen';

interface AdminAppPreviewProps {
  adminStore: StoreId;
  adminProducts: Product[];
  adminStoreStatus: StoreStatus;
  serverOffsetMs: number;
  onExitPreview: () => void;
}

const MAX_PER_PRODUCT = 5;

export function AdminAppPreview({
  adminStore,
  adminProducts,
  adminStoreStatus,
  serverOffsetMs,
  onExitPreview,
}: AdminAppPreviewProps) {
  const [previewStore, setPreviewStore] = useState<StoreId>(adminStore);
  const [otherProducts, setOtherProducts] = useState<Product[]>([]);
  const [otherStoreStatus, setOtherStoreStatus] = useState<StoreStatus | null>(null);
  const [loadingOtherStore, setLoadingOtherStore] = useState(false);

  const [viewMode, setViewMode] = useState<'open' | 'closed' | 'vacation'>(() =>
    adminStoreStatus.vacation_mode_enabled ? 'vacation' : 'open',
  );
  const [activeTab, setActiveTab] = useState<CustomerTab>('home');
  const [cartInitialStep, setCartInitialStep] = useState<'cart' | 'checkout'>('cart');
  const [searchQuery, setSearchQuery] = useState('');
  const [cartQuantities, setCartQuantities] = useState<Record<string, number>>({});
  const [comboOptInIds, setComboOptInIds] = useState<Record<string, boolean>>({});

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
    setComboOptInIds({});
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
    if (nextQty <= 0) {
      setComboOptInIds((prev) => {
        if (!prev[productId]) return prev;
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    }
  };

  const handleAddComboItem = (product: Product) => {
    if (!isComboConfigured(product)) return;
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
    const currentQty = cartQuantities[product.id] ?? 0;
    const alreadyCombo = Boolean(comboOptInIds[product.id]);

    const nextQty =
      currentQty === 0
        ? maxAllowed > 0
          ? 1
          : 0
        : alreadyCombo
          ? Math.min(maxAllowed, currentQty + 1)
          : currentQty;
    if (nextQty <= 0) return;

    setComboOptInIds((prev) => ({ ...prev, [product.id]: true }));
    if (nextQty !== currentQty) {
      setCartQuantities((prev) => ({ ...prev, [product.id]: nextQty }));
    }
  };

  const handleDisabledPlaceOrder = async (): Promise<PlaceOrderResult> => {
    throw new Error('Ordering is disabled in Admin App Preview.');
  };

  const handleResetPreview = () => {
    setCartQuantities({});
    setComboOptInIds({});
    setSearchQuery('');
    setActiveTab('home');
    setCartInitialStep('cart');
    setViewMode('open');
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      {/* Compact Full-Width Preview Toolbar */}
      <div className="shrink-0 border-b border-sky-200 bg-sky-50 px-3 py-2 sm:px-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onExitPreview}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Admin</span>
            </button>

            <span className="inline-flex items-center gap-1.5 rounded border border-sky-200 bg-white px-2 py-1 text-[11px] font-semibold text-sky-900">
              <Eye className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
              <span>
                Preview ({previewStoreConfig.name}) · Orders Disabled
              </span>
            </span>

            {activeStoreStatus.vacation_mode_enabled ? (
              <span className="hidden sm:inline-flex rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-[#0F5132]">
                Live Vacation Active
              </span>
            ) : !liveStoreOpen ? (
              <span className="hidden sm:inline-flex rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700">
                Live Store Closed
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center rounded-md border border-neutral-200 bg-white p-0.5"
              role="group"
              aria-label="Preview store state"
            >
              <button
                type="button"
                onClick={() => setViewMode('open')}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors ${
                  viewMode === 'open'
                    ? 'bg-[#0F5132] text-white shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <Store className="w-3 h-3" aria-hidden="true" />
                <span>Open App</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('closed')}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors ${
                  viewMode === 'closed'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-neutral-600 hover:text-red-700'
                }`}
              >
                <Moon className="w-3 h-3" aria-hidden="true" />
                <span>Closed Screen</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('vacation')}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors ${
                  viewMode === 'vacation'
                    ? 'bg-[#0B3B28] text-[#FAF7EE] shadow-xs'
                    : 'text-neutral-600 hover:text-[#0F5132]'
                }`}
              >
                <Palmtree className="w-3 h-3" aria-hidden="true" />
                <span>Vacation</span>
              </button>
            </div>

            {(totalCartItems > 0 || searchQuery || activeTab !== 'home' || viewMode !== 'open') && (
              <button
                type="button"
                onClick={handleResetPreview}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Screen Responsive Customer App Container */}
      <div className="relative flex-1 min-h-0 overflow-hidden [transform:translateZ(0)] bg-white">
        <div className="h-full overflow-y-auto [&_.min-h-screen]:min-h-full">
          {viewMode === 'vacation' && activeTab !== 'orders' ? (
            <>
              <VacationScreen
                selectedStore={previewStore}
                onSelectStore={handleSelectStore}
                customerUserId="preview00"
                vacationMessage={activeStoreStatus.vacation_message}
                expectedReturnDate={activeStoreStatus.expected_return_date}
                hasActiveOrder={false}
                onViewOrders={() => setActiveTab('orders')}
                previewMode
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
          ) : viewMode === 'closed' && activeTab !== 'orders' ? (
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
                  alertMessage={activeStoreStatus.alert_message}
                  alertMessages={activeStoreStatus.alert_messages}
                  storeStatus={activeStoreStatus}
                  serverOffsetMs={serverOffsetMs}
                  cartQuantities={cartQuantities}
                  comboOptInIds={comboOptInIds}
                  totalCartItems={totalCartItems}
                  customerUserId="preview00"
                  onSignOut={() => {}}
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
                />
              )}

              {activeTab === 'cart' && (
                <CartAndCheckout
                  selectedStore={previewStore}
                  initialStep={cartInitialStep}
                  products={activeProducts}
                  cartQuantities={cartQuantities}
                  comboOptInIds={comboOptInIds}
                  isBlocked={false}
                  hasActiveOrder={false}
                  storeStatus={activeStoreStatus}
                  serverOffsetMs={serverOffsetMs}
                  onIncrementItem={handleIncrementCart}
                  onDecrementItem={handleDecrementCart}
                  onAddComboItem={handleAddComboItem}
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
                  storeStatus={activeStoreStatus}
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
