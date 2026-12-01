import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Hourglass,
  Loader2,
  Minus,
  Plus,
  ShoppingBag,
} from 'lucide-react';
import {
  getStoreConfig,
  OrderStatus,
  type PlaceOrderResult,
  type Product,
  type StoreId,
} from '../../types/database';
import { evaluateCartCombos, type EvaluatedCartEntry } from '../../utils/combo';
import { formatINR, getAvailableStock } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { ProductImage } from '../ProductImage';

interface CartAndCheckoutProps {
  selectedStore: StoreId;
  initialStep?: 'cart' | 'checkout';
  products: Product[];
  cartQuantities: Record<string, number>;
  comboOptInIds: Record<string, boolean>;
  isBlocked: boolean;
  hasActiveOrder: boolean;
  onIncrementItem: (product: Product) => void;
  onDecrementItem: (productId: string) => void;
  onAddComboItem: (product: Product) => void;
  onContinueShopping: () => void;
  onPlaceOrder: () => Promise<PlaceOrderResult>;
  onViewMyOrders: () => void;
  previewMode?: boolean;
}

const MAX_PER_PRODUCT = 5;

export function CartAndCheckout({
  selectedStore,
  initialStep = 'cart',
  products,
  cartQuantities,
  comboOptInIds,
  isBlocked,
  hasActiveOrder,
  onIncrementItem,
  onDecrementItem,
  onAddComboItem,
  onContinueShopping,
  onPlaceOrder,
  onViewMyOrders,
  previewMode = false,
}: CartAndCheckoutProps) {
  const activeStore = getStoreConfig(selectedStore);

  const comboEval = evaluateCartCombos(products, cartQuantities, comboOptInIds);
  const {
    entries,
    regularEntries,
    appliedComboEntries,
    offersByQualifyingProductId,
  } = comboEval;

  const totalItems = comboEval.totalItems;
  const totalMrpAmount = comboEval.totalMrpAmount;
  const totalAmount = comboEval.totalPayableAmount;
  const totalSavings = comboEval.totalComboSavings;

  const hardStockIssues = entries.filter(({ product, qty }) => qty > product.total_stock);
  const queuedStockItems = entries.filter(
    ({ product, qty }) =>
      qty <= product.total_stock &&
      qty > getAvailableStock(product.total_stock, product.reserved_stock),
  );

  const canDirectCheckout =
    !isBlocked && !hasActiveOrder && hardStockIssues.length === 0;
  const [step, setStep] = useState<'cart' | 'checkout' | 'confirmed'>(() =>
    initialStep === 'checkout' && canDirectCheckout ? 'checkout' : 'cart',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<PlaceOrderResult | null>(null);

  const handleConfirmOrder = async () => {
    if (previewMode) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await onPlaceOrder();
      setConfirmedOrder(result);
      setStep('confirmed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'confirmed' && confirmedOrder) {
    const isQueued = confirmedOrder.status === OrderStatus.PENDING;

    return (
      <div className="min-h-screen bg-white pb-24">
        <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
          <div className="mx-auto flex h-14 max-w-2xl items-center gap-2.5 px-4">
            <NightBiteLogo size="sm" showText={false} />
            <h1 className="font-display text-base font-bold text-neutral-900">
              {isQueued ? 'Order Queued' : 'Order Accepted'} · {activeStore.name}
            </h1>
          </div>
        </header>

        <main className="mx-auto max-w-2xl px-4 pt-10">
          <div className="rounded-lg border border-neutral-200 bg-white p-6 text-center">
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${
                isQueued ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-[#0F5132]'
              }`}
            >
              {isQueued ? (
                <Hourglass className="w-7 h-7" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
              )}
            </div>

            <h2 className="mt-4 font-display text-xl font-bold text-neutral-900">
              {isQueued ? 'Order Added to Queue' : 'Order Accepted!'}
            </h2>
            <p className="mt-1.5 text-sm text-neutral-600">
              {isQueued
                ? confirmedOrder.queue_position
                  ? `You are in a queue (#${confirmedOrder.queue_position} in line). Your order will be automatically accepted if an earlier order is cancelled.`
                  : 'You are in a queue. Your order will be automatically accepted if an earlier order is cancelled.'
                : 'Your order is confirmed and ready for self pickup!'}
            </p>

            <div className="mt-6 border-t border-neutral-100 pt-4 text-left space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Order ID</span>
                <span className="font-mono font-semibold text-neutral-900">
                  #{confirmedOrder.order_number}
                </span>
              </div>
              {isQueued && confirmedOrder.queue_position && (
                <div className="flex items-center justify-between">
                  <span className="text-neutral-500">Queue Line</span>
                  <span className="font-display font-bold text-amber-700">
                    #{confirmedOrder.queue_position} in line
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Total Amount</span>
                <span className="font-mono font-semibold tabular-nums text-neutral-900">
                  {formatINR(confirmedOrder.total_amount)}
                </span>
              </div>
            </div>

            <p className="mt-4 text-xs text-neutral-500">
              {isQueued
                ? 'If remaining stock is collected before your turn, this order will be automatically rejected as out of stock.'
                : 'Self pickup at the designated room — view pickup location and 15-minute timer in My Orders.'}
            </p>

            <button
              type="button"
              onClick={onViewMyOrders}
              className="mt-6 flex h-12 w-full items-center justify-center rounded-lg bg-[#0F5132] px-4 text-sm font-semibold text-white hover:bg-[#0B3D26]"
            >
              View My Orders
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="min-h-screen bg-white pb-24">
        <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
          <div className="mx-auto flex h-14 max-w-2xl items-center gap-2.5 px-4">
            <NightBiteLogo size="sm" showText={false} />
            <h1 className="font-display text-base font-bold text-neutral-900">
              Cart · {activeStore.name}
            </h1>
          </div>
        </header>

        <main className="mx-auto max-w-2xl px-4 pt-16 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100 text-neutral-400">
            <ShoppingBag className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="mt-4 font-display text-base font-semibold text-neutral-900">
            Your cart is empty.
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            Add snacks from the menu to start your order.
          </p>
          <button
            type="button"
            onClick={onContinueShopping}
            className="mt-6 inline-flex h-11 items-center justify-center rounded-lg bg-[#0F5132] px-6 text-xs font-semibold tracking-wide text-white hover:bg-[#0B3D26]"
          >
            CONTINUE SHOPPING
          </button>
        </main>
      </div>
    );
  }

  const renderRegularCartCard = (entry: EvaluatedCartEntry) => {
    const { product, qty, effectiveUnitPrice, linePayableTotal } = entry;
    const available = getAvailableStock(product.total_stock, product.reserved_stock);
    const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
    const cardOffers = offersByQualifyingProductId[product.id] ?? [];

    return (
      <div
        key={product.id}
        className={`rounded-lg border bg-white transition-all duration-200 ${
          cardOffers.length > 0 ? 'border-emerald-200' : 'border-neutral-200'
        }`}
      >
        <div className="flex items-center gap-3 p-3">
          <ProductImage
            src={product.image_url}
            alt={product.name}
            compact
            className="h-14 w-14 shrink-0 rounded-md border border-neutral-100"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-neutral-900 truncate">{product.name}</p>
            <p className="mt-0.5 text-xs text-neutral-500">
              {product.pack_size} ·{' '}
              <span className="font-mono tabular-nums">{formatINR(effectiveUnitPrice)}</span>
            </p>
            {qty > product.total_stock ? (
              <p className="mt-0.5 text-[11px] font-medium text-red-700">
                Only {product.total_stock} left in stock
              </p>
            ) : qty > available ? (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                Reserved by earlier order · Will enter queue
              </p>
            ) : null}
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="inline-flex h-8 items-center rounded-md border border-[#0F5132] bg-white text-[#0F5132]">
              <button
                type="button"
                onClick={() => onDecrementItem(product.id)}
                aria-label={`Decrease ${product.name}`}
                className="flex h-8 w-7 items-center justify-center hover:bg-neutral-50"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="min-w-[22px] text-center font-display text-[13px] font-bold tabular-nums tracking-tight">
                {qty}
              </span>
              <button
                type="button"
                disabled={qty >= maxAllowed}
                onClick={() => onIncrementItem(product)}
                aria-label={`Increase ${product.name}`}
                className="flex h-8 w-7 items-center justify-center hover:bg-neutral-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums text-neutral-900">
              {formatINR(linePayableTotal)}
            </span>
          </div>
        </div>

        {cardOffers.length > 0 && (
          <div className="border-t border-emerald-100 bg-emerald-50/25 px-3 py-2.5 rounded-b-lg">
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-display text-xs font-bold text-neutral-900">
                Frequently bought together
              </p>
              <span className="text-[10px] font-medium text-[#0F5132] truncate">
                Unlocked with {product.name}
              </span>
            </div>

            <div className="mt-2 flex gap-2.5 overflow-x-auto pb-1">
              {cardOffers.map((offer) => {
                const offerAvailable = getAvailableStock(
                  offer.product.total_stock,
                  offer.product.reserved_stock,
                );
                const offerMaxAllowed = Math.min(MAX_PER_PRODUCT, offerAvailable);
                const offerCanIncrement = offer.inCartQty < offerMaxAllowed;

                return (
                  <div
                    key={offer.product.id}
                    className="flex w-[156px] sm:w-[172px] shrink-0 flex-col justify-between rounded-lg border border-emerald-200/80 bg-white p-2"
                  >
                    <div className="flex items-start gap-2">
                      <ProductImage
                        src={offer.product.image_url}
                        alt={offer.product.name}
                        compact
                        className="h-10 w-10 shrink-0 rounded border border-neutral-100 bg-neutral-50"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold leading-snug text-neutral-900 line-clamp-2">
                          {offer.product.name}
                        </p>
                        <p className="mt-0.5 text-[10px] font-semibold text-[#0F5132]">
                          Save {formatINR(offer.savingsPerUnit)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-1.5">
                      <div className="flex items-baseline gap-1">
                        <span className="font-mono text-xs font-bold tabular-nums text-[#0F5132]">
                          {formatINR(offer.comboPrice)}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-neutral-400 line-through">
                          {formatINR(offer.mrpPrice)}
                        </span>
                      </div>

                      {offer.isComboAppliedInCart && offer.inCartQty > 0 ? (
                        <div className="inline-flex h-7 shrink-0 items-center rounded-md bg-[#0F5132] text-white">
                          <button
                            type="button"
                            onClick={() => onDecrementItem(offer.product.id)}
                            aria-label={`Decrease combo quantity of ${offer.product.name}`}
                            className="flex h-7 w-6 items-center justify-center rounded-l-md hover:bg-[#0B3D26]"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-[16px] text-center font-display text-xs font-bold tabular-nums">
                            {offer.inCartQty}
                          </span>
                          <button
                            type="button"
                            disabled={!offerCanIncrement}
                            onClick={() => onAddComboItem(offer.product)}
                            aria-label={`Increase combo quantity of ${offer.product.name}`}
                            className="flex h-7 w-6 items-center justify-center rounded-r-md hover:bg-[#0B3D26] disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onAddComboItem(offer.product)}
                          aria-label={`Add ${offer.product.name} combo at ${formatINR(offer.comboPrice)}`}
                          className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-md border border-[#0F5132] bg-white px-2 text-[11px] font-bold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white active:scale-[0.98]"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          <span>Add</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`min-h-screen bg-white ${step === 'cart' ? 'pb-40' : 'pb-28'}`}>
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-2.5 px-4">
          {step === 'checkout' ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setStep('cart');
              }}
              aria-label="Back to cart"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-700 hover:bg-neutral-100"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          ) : (
            <NightBiteLogo size="sm" showText={false} />
          )}
          <h1 className="font-display text-base font-bold text-neutral-900">
            {step === 'checkout' ? `Checkout · ${activeStore.name}` : `Your Cart · ${activeStore.name}`}
          </h1>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-4 space-y-4">
        {previewMode && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50 p-3.5 text-xs leading-relaxed text-sky-900"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-sky-700" aria-hidden="true" />
            <span>
              <strong>Preview Mode:</strong> Real orders cannot be placed here. You can test item quantities, combo offers, and checkout layout.
            </span>
          </div>
        )}

        {isBlocked && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs leading-relaxed text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Your account has temporarily been restricted. Please contact the NightBite team.
            </span>
          </div>
        )}

        {!isBlocked && hasActiveOrder && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                You already have an active order in progress. You can place a new order once it is delivered or cancelled.
              </span>
            </div>
            <button
              type="button"
              onClick={onViewMyOrders}
              className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              View Order
            </button>
          </div>
        )}

        {hardStockIssues.length > 0 && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs leading-relaxed text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Out of stock for {hardStockIssues.map((s) => s.product.name).join(', ')}. Adjust quantities before ordering.
            </span>
          </div>
        )}

        {hardStockIssues.length === 0 && queuedStockItems.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900"
          >
            <Hourglass className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {queuedStockItems.map((s) => s.product.name).join(', ')} currently reserved by earlier uncollected orders. Placing your order will add you to the <strong>queue</strong> — if an earlier order is cancelled, yours will be automatically accepted!
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs leading-relaxed text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {step === 'cart' ? (
          <>
            {/* Regular Cart Items (each qualifying card expands smoothly with its unlocked combo carousel) */}
            {regularEntries.length > 0 && (
              <div className="space-y-2.5">
                {regularEntries.map((entry) => renderRegularCartCard(entry))}
              </div>
            )}

            {/* Selected Special Combo Offers Summary */}
            {appliedComboEntries.length > 0 && (
              <section className="space-y-2" aria-labelledby="cart-combos-heading">
                <div className="flex items-baseline justify-between gap-2">
                  <h2
                    id="cart-combos-heading"
                    className="font-display text-xs font-bold uppercase tracking-wider text-neutral-700"
                  >
                    Special combo offers
                  </h2>
                  {totalSavings > 0 && (
                    <span className="text-xs font-semibold text-[#0F5132]">
                      Saving {formatINR(totalSavings)}
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {appliedComboEntries.map((entry) => {
                    const available = getAvailableStock(
                      entry.product.total_stock,
                      entry.product.reserved_stock,
                    );
                    const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
                    return (
                      <div
                        key={entry.product.id}
                        className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/35 p-2.5"
                      >
                        <ProductImage
                          src={entry.product.image_url}
                          alt={entry.product.name}
                          compact
                          className="h-12 w-12 shrink-0 rounded-md border border-neutral-100 bg-white"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold text-neutral-900 truncate">
                            {entry.product.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-neutral-500 truncate">
                            With {entry.qualifiedByProductName}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span className="font-mono text-sm font-bold tabular-nums text-[#0F5132]">
                              {formatINR(entry.effectiveUnitPrice)}
                            </span>
                            <span className="font-mono text-xs tabular-nums text-neutral-400 line-through">
                              {formatINR(entry.mrpUnitPrice)}
                            </span>
                            <span className="rounded bg-[#0F5132] px-1.5 py-0.5 text-[10px] font-bold text-white">
                              Save {formatINR(entry.totalSavings)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <div className="inline-flex h-8 items-center rounded-md bg-[#0F5132] text-white">
                            <button
                              type="button"
                              onClick={() => onDecrementItem(entry.product.id)}
                              aria-label={`Decrease ${entry.product.name}`}
                              className="flex h-8 w-7 items-center justify-center rounded-l-md hover:bg-[#0B3D26]"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="min-w-[20px] text-center font-display text-xs font-bold tabular-nums">
                              {entry.qty}
                            </span>
                            <button
                              type="button"
                              disabled={entry.qty >= maxAllowed}
                              onClick={() => onAddComboItem(entry.product)}
                              aria-label={`Increase ${entry.product.name}`}
                              className="flex h-8 w-7 items-center justify-center rounded-r-md hover:bg-[#0B3D26] disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex items-baseline gap-1 text-[11px]">
                            <span className="font-mono font-semibold tabular-nums text-neutral-900">
                              {formatINR(entry.linePayableTotal)}
                            </span>
                            <span className="font-mono tabular-nums text-neutral-400 line-through">
                              {formatINR(entry.lineMrpTotal)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Cart Bill Summary */}
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-neutral-600">
                <span>Items ({totalItems})</span>
                <span className="font-mono tabular-nums">
                  {formatINR(totalSavings > 0 ? totalMrpAmount : totalAmount)}
                </span>
              </div>
              {totalSavings > 0 && (
                <div className="flex items-center justify-between font-medium text-[#0F5132]">
                  <span>Combo Savings</span>
                  <span className="font-mono tabular-nums">-{formatINR(totalSavings)}</span>
                </div>
              )}
              <div className="border-t border-neutral-200 pt-2.5 flex items-center justify-between font-semibold text-neutral-900">
                <span>TOTAL</span>
                <span className="font-mono text-base tabular-nums">{formatINR(totalAmount)}</span>
              </div>
            </div>
          </>
        ) : (
          /* Checkout Order Summary */
          <div className="space-y-4">
            <div className="rounded-lg border border-neutral-200 bg-white p-4 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-neutral-900">
                  Order Summary
                </h2>
                {regularEntries.length > 0 && (
                  <div className="mt-2 divide-y divide-neutral-100">
                    {regularEntries.map((entry) => (
                      <div
                        key={entry.product.id}
                        className="flex items-center justify-between py-2.5 text-sm"
                      >
                        <div className="min-w-0 pr-3">
                          <p className="font-medium text-neutral-900 truncate">
                            {entry.product.name}{' '}
                            <span className="font-display text-xs font-semibold tabular-nums text-neutral-500">
                              × {entry.qty}
                            </span>
                          </p>
                          <p className="text-xs text-neutral-500">
                            {entry.product.pack_size} · {formatINR(entry.effectiveUnitPrice)} each
                          </p>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-neutral-900 shrink-0">
                          {formatINR(entry.linePayableTotal)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {appliedComboEntries.length > 0 && (
                <div className="space-y-2 border-t border-neutral-100 pt-3">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-xs font-bold uppercase tracking-wider text-neutral-700">
                      Special combo offers
                    </h3>
                    <span className="text-xs font-semibold text-[#0F5132]">
                      Save {formatINR(totalSavings)}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {appliedComboEntries.map((entry) => (
                      <div
                        key={entry.product.id}
                        className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/35 p-2.5"
                      >
                        <ProductImage
                          src={entry.product.image_url}
                          alt={entry.product.name}
                          compact
                          className="h-10 w-10 shrink-0 rounded border border-neutral-100 bg-white"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-neutral-900 truncate">
                            {entry.product.name}{' '}
                            <span className="font-display font-semibold tabular-nums text-neutral-500">
                              × {entry.qty}
                            </span>
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="font-mono text-xs font-bold tabular-nums text-[#0F5132]">
                              {formatINR(entry.effectiveUnitPrice)}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-neutral-400 line-through">
                              {formatINR(entry.mrpUnitPrice)}
                            </span>
                            <span className="rounded bg-[#0F5132] px-1.5 py-0.5 text-[10px] font-bold text-white">
                              Save {formatINR(entry.totalSavings)}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono text-xs font-bold tabular-nums text-neutral-900">
                            {formatINR(entry.linePayableTotal)}
                          </span>
                          <span className="block font-mono text-[10px] tabular-nums text-neutral-400 line-through">
                            {formatINR(entry.lineMrpTotal)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-neutral-200 pt-3 space-y-1.5">
                {totalSavings > 0 && (
                  <div className="flex items-center justify-between text-xs font-semibold text-[#0F5132]">
                    <span>Combo Savings</span>
                    <span className="font-mono tabular-nums">-{formatINR(totalSavings)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-neutral-900">Total Payable</span>
                  <span className="font-mono text-base font-bold tabular-nums text-neutral-900">
                    {formatINR(totalAmount)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-xs">
              <span className="text-neutral-500 font-medium">Pickup</span>
              <span className="font-semibold text-neutral-800 text-right">
                Self pickup at the designated room
              </span>
            </div>

            {previewMode ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled
                  className="flex h-12 w-full items-center justify-center rounded-lg border border-neutral-300 bg-neutral-100 px-4 text-xs font-semibold tracking-wide text-neutral-500 cursor-not-allowed"
                >
                  PREVIEW ONLY · ORDERING DISABLED
                </button>
                <p className="text-center text-[11px] text-neutral-500">
                  Real orders are disabled in Admin App Preview.
                </p>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  submitting || isBlocked || hasActiveOrder || hardStockIssues.length > 0
                }
                onClick={handleConfirmOrder}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0F5132] px-4 text-sm font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>PLACING ORDER...</span>
                  </>
                ) : (
                  <span>PLACE ORDER</span>
                )}
              </button>
            )}
          </div>
        )}
      </main>

      {step === 'cart' && (
        <div className="fixed bottom-14 left-0 right-0 z-30 border-t border-neutral-200 bg-white/95 backdrop-blur-xs px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-base font-bold tabular-nums text-neutral-900">
                  {formatINR(totalAmount)}
                </span>
                {totalSavings > 0 && (
                  <span className="font-mono text-xs tabular-nums text-neutral-400 line-through">
                    {formatINR(totalMrpAmount)}
                  </span>
                )}
              </div>
              <p className="text-[11px] font-medium text-neutral-600 truncate">
                <span className="font-display font-bold tabular-nums text-[#0F5132]">
                  {totalItems}
                </span>{' '}
                {totalItems === 1 ? 'item' : 'items'}
                {totalSavings > 0 && (
                  <span className="ml-1.5 font-semibold text-[#0F5132]">
                    · Save {formatINR(totalSavings)}
                  </span>
                )}
              </p>
            </div>

            <button
              type="button"
              disabled={isBlocked || hasActiveOrder || hardStockIssues.length > 0}
              onClick={() => {
                setError(null);
                setStep('checkout');
              }}
              className="shrink-0 rounded-lg bg-[#0F5132] px-6 py-2.5 text-sm font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98]"
            >
              Checkout
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
