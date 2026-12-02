import { useEffect, useState } from 'react';
import {
  BellRing,
  ChevronRight,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  User,
  X,
} from 'lucide-react';
import {
  DEFAULT_ANIMATED_MESSAGES,
  getAnimatedMessageTheme,
  getStoreConfig,
  type Product,
  type StoreId,
  type StoreStatus,
} from '../../types/database';
import { evaluateCartCombos } from '../../utils/combo';
import {
  formatINR,
  getAvailableStock,
  sortProductsByAvailability,
} from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { ProductImage } from '../ProductImage';
import { PWAInstallButton } from '../PWAInstallButton';
import { StoreSelector } from '../StoreSelector';
import { ComboOfferSheet } from './ComboOfferSheet';
import { StoreClosingBadge } from './StoreClosingBadge';

interface CustomerMarketplaceProps {
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  products: Product[];
  loading: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  alertMessage?: string;
  alertMessages?: string[];
  storeStatus?: StoreStatus;
  serverOffsetMs?: number;
  cartQuantities: Record<string, number>;
  comboOptInIds: Record<string, boolean>;
  totalCartItems: number;
  customerUserId: string;
  onSignOut: () => void;
  onIncrementItem: (product: Product) => void;
  onDecrementItem: (productId: string) => void;
  onAddComboItem: (product: Product) => void;
  onOpenCart: () => void;
  onOpenCheckout: () => void;
}

const MAX_PER_PRODUCT = 5;

export function CustomerMarketplace({
  selectedStore,
  onSelectStore,
  products,
  loading,
  searchQuery,
  onSearchChange,
  alertMessage = '',
  alertMessages,
  storeStatus,
  serverOffsetMs = 0,
  cartQuantities,
  comboOptInIds,
  totalCartItems,
  onIncrementItem,
  onDecrementItem,
  onAddComboItem,
  onOpenCart,
  onOpenCheckout,
}: CustomerMarketplaceProps) {
  const activeStore = getStoreConfig(selectedStore);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const sortedProducts = sortProductsByAvailability(products);
  const filteredProducts = normalizedQuery
    ? sortedProducts.filter((p) => p.name.toLowerCase().includes(normalizedQuery))
    : sortedProducts;
  const availableProducts = filteredProducts.filter(
    (p) => getAvailableStock(p.total_stock, p.reserved_stock) > 0,
  );
  const soldOutProducts = filteredProducts.filter(
    (p) => getAvailableStock(p.total_stock, p.reserved_stock) <= 0,
  );
  const comboEval = evaluateCartCombos(products, cartQuantities, comboOptInIds);
  const [activeComboSheetProductId, setActiveComboSheetProductId] = useState<string | null>(null);

  useEffect(() => {
    setActiveComboSheetProductId(null);
  }, [selectedStore]);

  const activeSheetProduct = activeComboSheetProductId
    ? products.find((p) => p.id === activeComboSheetProductId) ?? null
    : null;
  const activeSheetOffers =
    activeSheetProduct && (cartQuantities[activeSheetProduct.id] ?? 0) > 0
      ? (comboEval.offersByQualifyingProductId[activeSheetProduct.id] ?? [])
      : [];

  const handleAddProductWithComboPrompt = (product: Product) => {
    const prevQty = cartQuantities[product.id] ?? 0;
    onIncrementItem(product);

    if (prevQty === 0) {
      const nextQuantities = { ...cartQuantities, [product.id]: 1 };
      const nextOptIns = { ...comboOptInIds, [product.id]: false };
      const nextEval = evaluateCartCombos(products, nextQuantities, nextOptIns);
      const unlockedForProduct = nextEval.offersByQualifyingProductId[product.id] ?? [];
      if (unlockedForProduct.length > 0) {
        setActiveComboSheetProductId(product.id);
      }
    }
  };

  const trimmedAlert = alertMessage.trim();
  const [searchOpen, setSearchOpen] = useState(false);

  const rawMessages =
    alertMessages !== undefined
      ? alertMessages.map((m) => m.trim()).filter(Boolean)
      : [
          ...(trimmedAlert ? [trimmedAlert] : []),
          ...DEFAULT_ANIMATED_MESSAGES,
        ];

  const notices = rawMessages.map((text, idx) => ({
    id: `notice-${idx}`,
    text,
    theme: getAnimatedMessageTheme(idx),
  }));

  const [noticeIndex, setNoticeIndex] = useState(0);
  const [noticePaused, setNoticePaused] = useState(false);
  const noticesKey = rawMessages.join('||');

  useEffect(() => {
    setNoticeIndex(0);
  }, [noticesKey, selectedStore]);

  useEffect(() => {
    if (notices.length <= 1 || noticePaused) return;
    const timer = window.setInterval(() => {
      setNoticeIndex((prev) => (prev + 1) % notices.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [notices.length, noticePaused]);

  const activeNoticeIndex = notices.length > 0 ? noticeIndex % notices.length : 0;
  const activeNotice = notices[activeNoticeIndex] ?? null;

  return (
    <div className={`min-h-screen bg-white ${totalCartItems > 0 ? 'pb-36' : 'pb-20'}`}>
      {/* Compact Sticky Top Header with Search Button, User ID & Cart */}
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-1.5">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <NightBiteLogo size="sm" />
            <StoreClosingBadge
              storeStatus={storeStatus}
              serverOffsetMs={serverOffsetMs}
            />
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton compact />

            {/* Search Button (to the left of user profile ID) */}
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              aria-label="Search snacks"
              className={`relative inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors shrink-0 ${
                searchQuery || searchOpen
                  ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132]'
                  : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <Search className="w-4 h-4 text-[#0F5132]" aria-hidden="true" />
              <span className="hidden sm:inline">Search</span>
              {searchQuery && (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0F5132] text-[10px] font-bold text-white">
                  1
                </span>
              )}
            </button>

            {/* User Profile Icon */}
            <div
              role="img"
              aria-label="Customer profile"
              title="Customer profile"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-neutral-200 bg-neutral-50"
            >
              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F5132] text-white">
                <User className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            </div>

            {/* Cart Button */}
            <button
              type="button"
              onClick={onOpenCart}
              aria-label={`Open cart with ${totalCartItems} items`}
              className="relative inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 text-sm font-medium text-neutral-900 transition-colors hover:bg-neutral-50 shrink-0"
            >
              <ShoppingBag className="w-4 h-4 text-[#0F5132]" aria-hidden="true" />
              <span className="font-display tabular-nums text-xs font-bold tracking-tight">
                {totalCartItems}
              </span>
            </button>
          </div>
        </div>

        {/* Collapsible Search Input Bar */}
        {(searchOpen || searchQuery) && (
          <div className="border-t border-neutral-100 bg-neutral-50 px-4 py-2.5">
            <div className="mx-auto max-w-6xl relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 w-4 h-4 -translate-y-1/2 text-neutral-400"
                aria-hidden="true"
              />
              <input
                type="search"
                autoFocus
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search snacks, chips, chocolates..."
                aria-label="Search snacks"
                className="h-10 w-full rounded-lg border border-neutral-200 bg-white pl-10 pr-10 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-neutral-400 hover:text-neutral-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-3">
        <div className="mb-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <StoreSelector
              compact
              selectedStore={selectedStore}
              onSelectStore={onSelectStore}
            />
          </div>

          {activeNotice && (
            <button
              type="button"
              onClick={() => setNoticeIndex((prev) => (prev + 1) % notices.length)}
              onMouseEnter={() => setNoticePaused(true)}
              onMouseLeave={() => setNoticePaused(false)}
              aria-live="polite"
              title="Tap to view next message"
              className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-all duration-300 ${activeNotice.theme.containerClass}`}
            >
              <div
                key={`${activeNotice.id}-${activeNoticeIndex}-${activeNotice.text}`}
                className="animate-ticker-flip flex min-w-0 flex-1 items-center gap-2.5"
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${activeNotice.theme.iconWrapClass}`}
                  aria-hidden="true"
                >
                  <BellRing className="h-3.5 w-3.5" strokeWidth={2.2} />
                </span>
                <span
                  className={`min-w-0 flex-1 text-xs sm:text-[13px] leading-snug break-words ${activeNotice.theme.textClass}`}
                >
                  {activeNotice.text}
                </span>
              </div>

              {notices.length > 1 && (
                <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                  {notices.map((n, idx) => (
                    <span
                      key={n.id}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        idx === activeNoticeIndex
                          ? `w-3 ${activeNotice.theme.barActiveClass}`
                          : `w-1.5 ${activeNotice.theme.barInactiveClass}`
                      }`}
                    />
                  ))}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Product Section */}
        <section className="mt-3" aria-labelledby="snacks-heading">
          <div className="mb-3">
            <h1 id="snacks-heading" className="font-display text-base font-bold text-neutral-900">
              Snacks &amp; More
            </h1>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-neutral-200 bg-white p-2.5 animate-pulse"
                >
                  <div className="aspect-[4/3] w-full rounded-md bg-neutral-100" />
                  <div className="mt-2 h-4 w-3/4 rounded bg-neutral-100" />
                  <div className="mt-1 h-3 w-1/3 rounded bg-neutral-100" />
                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="h-4 w-10 rounded bg-neutral-100" />
                    <div className="h-8 w-16 rounded-md bg-neutral-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-8 text-center">
              <p className="text-sm font-medium text-neutral-700">
                {normalizedQuery
                  ? `No snacks matching "${searchQuery.trim()}" in ${activeStore.name}.`
                  : `No snacks are currently listed in ${activeStore.name}.`}
              </p>
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="mt-3 inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {availableProducts.length > 0 && (
                <div className="grid grid-cols-2 items-start gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-4">
                  {availableProducts.map((product) => {
                    const available = getAvailableStock(product.total_stock, product.reserved_stock);
                    const qty = cartQuantities[product.id] ?? 0;
                    const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
                    const canIncrement = qty < maxAllowed;
                    const cartEntry = comboEval.entryMap[product.id];
                    const productOffers =
                      qty > 0 && !cartEntry?.isComboApplied
                        ? (comboEval.offersByQualifyingProductId[product.id] ?? [])
                        : [];

                    return (
                      <article
                        key={product.id}
                        className="flex flex-col justify-between rounded-lg border border-neutral-200 bg-white p-2.5 shadow-xs"
                      >
                        <div>
                          <div className="relative overflow-hidden rounded-md bg-neutral-50 border border-neutral-100">
                            <ProductImage
                              src={product.image_url}
                              alt={product.name}
                              className="aspect-[4/3] w-full"
                            />
                          </div>

                          <h2 className="mt-2 text-xs font-semibold leading-snug text-neutral-900 line-clamp-2 min-h-[2.2rem]">
                            {product.name}
                          </h2>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-neutral-500">{product.pack_size}</span>
                            <span
                              className={`font-display text-xs font-semibold tabular-nums tracking-tight ${
                                available <= 5 ? 'text-amber-700' : 'text-[#0F5132]'
                              }`}
                            >
                              {available} left
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="mt-2.5 flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold tabular-nums text-neutral-900">
                              {formatINR(product.selling_price)}
                            </span>

                            {qty === 0 ? (
                              <button
                                type="button"
                                onClick={() => handleAddProductWithComboPrompt(product)}
                                className="h-8 min-w-[60px] rounded-md border border-[#0F5132] bg-white px-2.5 text-xs font-semibold tracking-wide text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white active:scale-[0.98]"
                              >
                                ADD
                              </button>
                            ) : (
                              <div className="inline-flex h-8 items-center rounded-md bg-[#0F5132] text-white">
                                <button
                                  type="button"
                                  onClick={() => onDecrementItem(product.id)}
                                  aria-label={`Decrease quantity of ${product.name}`}
                                  className="flex h-8 w-7 items-center justify-center rounded-l-md hover:bg-[#0B3D26]"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="min-w-[22px] text-center font-display text-[13px] font-bold tabular-nums tracking-tight">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!canIncrement}
                                  onClick={() => onIncrementItem(product)}
                                  aria-label={`Increase quantity of ${product.name}`}
                                  className="flex h-8 w-7 items-center justify-center rounded-r-md hover:bg-[#0B3D26] disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {productOffers.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveComboSheetProductId(product.id)}
                              className="mt-2 flex w-full items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/50 px-2 py-1 text-[10px] font-semibold text-[#0F5132] transition-colors hover:bg-emerald-50"
                            >
                              <span>
                                {productOffers.length} combo{' '}
                                {productOffers.length === 1 ? 'offer' : 'offers'}
                              </span>
                              <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {soldOutProducts.length > 0 && (
                <div className="space-y-2.5">
                  {availableProducts.length > 0 && (
                    <div className="flex items-center gap-3 pt-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                        Sold Out ({soldOutProducts.length})
                      </span>
                      <div className="h-px flex-1 bg-neutral-200" />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-4">
                    {soldOutProducts.map((product) => (
                      <article
                        key={product.id}
                        className="flex flex-col justify-between rounded-lg border border-neutral-200 bg-neutral-50/60 p-2.5"
                      >
                        <div>
                          <div className="relative overflow-hidden rounded-md bg-neutral-50 border border-neutral-100">
                            <ProductImage
                              src={product.image_url}
                              alt={product.name}
                              className="aspect-[4/3] w-full opacity-50"
                            />
                          </div>

                          <h2 className="mt-2 text-xs font-semibold leading-snug text-neutral-600 line-clamp-2 min-h-[2.2rem]">
                            {product.name}
                          </h2>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-neutral-400">{product.pack_size}</span>
                            <span className="font-display text-xs font-semibold tabular-nums tracking-tight text-neutral-400">
                              Sold out
                            </span>
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold tabular-nums text-neutral-500">
                            {formatINR(product.selling_price)}
                          </span>

                          <button
                            type="button"
                            disabled
                            className="h-8 rounded-md border border-neutral-200 bg-neutral-100 px-2 text-[10px] font-semibold tracking-wide text-neutral-500 cursor-not-allowed whitespace-nowrap"
                          >
                            OUT OF STOCK
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Clean Footer */}
        <footer className="mt-8 border-t border-neutral-100 py-4 text-center text-xs text-neutral-400">
          NightBite · Self pickup at the designated room
        </footer>
      </main>

      {totalCartItems > 0 && (
        <div className="fixed bottom-14 left-0 right-0 z-30 border-t border-neutral-200 bg-white/95 backdrop-blur-xs px-4 py-2.5 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-neutral-700 truncate">
                <span className="font-display font-bold tabular-nums text-[#0F5132]">
                  {totalCartItems}
                </span>{' '}
                {totalCartItems === 1 ? 'item' : 'items'} ·{' '}
                <span className="font-mono text-sm font-bold tabular-nums text-neutral-900">
                  {formatINR(comboEval.totalPayableAmount)}
                </span>
              </p>
              {comboEval.totalComboSavings > 0 && (
                <p className="text-[11px] font-semibold text-[#0F5132]">
                  Saving {formatINR(comboEval.totalComboSavings)} on combos
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenCheckout}
              className="shrink-0 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] active:scale-[0.98]"
            >
              Checkout
            </button>
          </div>
        </div>
      )}
      {activeSheetProduct && activeSheetOffers.length > 0 && (
        <ComboOfferSheet
          qualifyingProduct={activeSheetProduct}
          offers={activeSheetOffers}
          onAddComboItem={onAddComboItem}
          onDecrementItem={onDecrementItem}
          onClose={() => setActiveComboSheetProductId(null)}
        />
      )}
    </div>
  );
}
