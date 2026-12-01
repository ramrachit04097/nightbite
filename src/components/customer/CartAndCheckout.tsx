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
import { formatINR, getAvailableStock, getEffectiveMinCartItems } from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { ProductImage } from '../ProductImage';

interface CartAndCheckoutProps {
  selectedStore: StoreId;
  initialStep?: 'cart' | 'checkout';
  products: Product[];
  cartQuantities: Record<string, number>;
  isBlocked: boolean;
  hasActiveOrder: boolean;
  onIncrementItem: (product: Product) => void;
  onDecrementItem: (productId: string) => void;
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
  isBlocked,
  hasActiveOrder,
  onIncrementItem,
  onDecrementItem,
  onContinueShopping,
  onPlaceOrder,
  onViewMyOrders,
  previewMode = false,
}: CartAndCheckoutProps) {
  const activeStore = getStoreConfig(selectedStore);

  const productMap = new Map(products.map((p) => [p.id, p]));
  const cartEntries = Object.entries(cartQuantities)
    .filter(([, qty]) => qty > 0)
    .map(([productId, qty]) => {
      const product = productMap.get(productId);
      return product ? { product, qty } : null;
    })
    .filter((entry): entry is { product: Product; qty: number } => entry !== null);

  const totalItems = cartEntries.reduce((sum, item) => sum + item.qty, 0);
  const totalAmount = cartEntries.reduce(
    (sum, item) => sum + item.product.selling_price * item.qty,
    0,
  );

  const hardStockIssues = cartEntries.filter(
    ({ product, qty }) => qty > product.total_stock,
  );
  const queuedStockItems = cartEntries.filter(
    ({ product, qty }) =>
      qty <= product.total_stock &&
      qty > getAvailableStock(product.total_stock, product.reserved_stock),
  );
  const minCartItems = getEffectiveMinCartItems(products);
  const belowMinItems = totalItems < minCartItems;
  const itemsNeeded = Math.max(0, minCartItems - totalItems);

  const canDirectCheckout =
    !isBlocked && !hasActiveOrder && hardStockIssues.length === 0 && !belowMinItems;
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
                isQueued
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-emerald-50 text-[#0F5132]'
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

  if (cartEntries.length === 0) {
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

  return (
    <div className="min-h-screen bg-white pb-28">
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
              <strong>Preview Mode:</strong> Real orders cannot be placed here. You can test item quantities, minimum cart limits, and checkout layout.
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

        {belowMinItems && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Minimum order is <strong>{minCartItems} items</strong>. Add{' '}
                <strong>{itemsNeeded} more item{itemsNeeded > 1 ? 's' : ''}</strong> to proceed to checkout.
              </span>
            </div>
            <button
              type="button"
              onClick={onContinueShopping}
              className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              Add Snacks
            </button>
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
            <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 bg-white">
              {cartEntries.map(({ product, qty }) => {
                const available = getAvailableStock(product.total_stock, product.reserved_stock);
                const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
                const subtotal = product.selling_price * qty;

                return (
                  <div key={product.id} className="flex items-center gap-3 p-3">
                    <ProductImage
                      src={product.image_url}
                      alt={product.name}
                      compact
                      className="h-14 w-14 shrink-0 rounded-md border border-neutral-100"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-neutral-900 truncate">
                        {product.name}
                      </p>
                      <p className="mt-0.5 text-xs text-neutral-500">
                        {product.pack_size} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatINR(product.selling_price)}
                        </span>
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
                        {formatINR(subtotal)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Cart Bill Summary */}
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-neutral-600">
                <span>Items ({totalItems})</span>
                <span className="font-mono tabular-nums">{formatINR(totalAmount)}</span>
              </div>
              <div className="border-t border-neutral-200 pt-2.5 flex items-center justify-between font-semibold text-neutral-900">
                <span>TOTAL</span>
                <span className="font-mono text-base tabular-nums">{formatINR(totalAmount)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={isBlocked || hasActiveOrder || hardStockIssues.length > 0 || belowMinItems}
              onClick={() => {
                setError(null);
                setStep('checkout');
              }}
              className="flex h-12 w-full items-center justify-center rounded-lg bg-[#0F5132] px-4 text-sm font-semibold tracking-wide text-white transition-colors hover:bg-[#0B3D26] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {belowMinItems
                ? `ADD ${itemsNeeded} MORE ITEM${itemsNeeded > 1 ? 'S' : ''} (MIN ${minCartItems})`
                : 'CHECKOUT'}
            </button>
          </>
        ) : (
          /* Checkout Order Summary */
          <div className="space-y-4">
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="font-display text-sm font-semibold text-neutral-900">
                Order Summary
              </h2>
              <div className="mt-3 divide-y divide-neutral-100">
                {cartEntries.map(({ product, qty }) => (
                  <div
                    key={product.id}
                    className="flex items-center justify-between py-2.5 text-sm"
                  >
                    <div className="min-w-0 pr-3">
                      <p className="font-medium text-neutral-900 truncate">
                        {product.name}{' '}
                        <span className="font-display text-xs font-semibold tabular-nums text-neutral-500">
                          × {qty}
                        </span>
                      </p>
                      <p className="text-xs text-neutral-500">
                        {product.pack_size} · {formatINR(product.selling_price)} each
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-neutral-900 shrink-0">
                      {formatINR(product.selling_price * qty)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-3 border-t border-neutral-200 pt-3 flex items-center justify-between">
                <span className="text-sm font-semibold text-neutral-900">Total Payable</span>
                <span className="font-mono text-base font-bold tabular-nums text-neutral-900">
                  {formatINR(totalAmount)}
                </span>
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
                  submitting || isBlocked || hasActiveOrder || hardStockIssues.length > 0 || belowMinItems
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
    </div>
  );
}
