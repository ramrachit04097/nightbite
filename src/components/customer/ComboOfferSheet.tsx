import { useEffect } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import type { Product } from '../../types/database';
import type { UnlockedComboOffer } from '../../utils/combo';
import { formatINR, getAvailableStock } from '../../utils/format';
import { ProductImage } from '../ProductImage';

interface ComboOfferSheetProps {
  qualifyingProduct: Product;
  offers: UnlockedComboOffer[];
  onAddComboItem: (product: Product) => void;
  onDecrementItem: (productId: string) => void;
  onClose: () => void;
}

const MAX_PER_PRODUCT = 5;

export function ComboOfferSheet({
  qualifyingProduct,
  offers,
  onAddComboItem,
  onDecrementItem,
  onClose,
}: ComboOfferSheetProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (offers.length === 0) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="combo-sheet-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[1px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up flex w-full max-w-xl flex-col rounded-t-2xl bg-white shadow-2xl"
      >
        {/* Subtle Drag Handle */}
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="h-1 w-10 rounded-full bg-neutral-300" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between gap-3 border-b border-neutral-100 px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <ProductImage
              src={qualifyingProduct.image_url}
              alt={qualifyingProduct.name}
              compact
              className="h-10 w-10 shrink-0 rounded-lg border border-neutral-100 bg-neutral-50"
            />
            <div className="min-w-0">
              <h2
                id="combo-sheet-title"
                className="font-display text-sm sm:text-base font-bold text-neutral-900 truncate"
              >
                Frequently bought together
              </h2>
              <p className="text-xs font-medium text-[#0F5132] truncate">
                Unlocked with {qualifyingProduct.name}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close combo offers"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-neutral-200 bg-neutral-50 text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Spacious Combo Offers Body */}
        <div className="max-h-[65vh] overflow-y-auto px-4 pt-3.5 pb-5 pb-safe">
          {offers.length === 1 ? (
            (() => {
              const offer = offers[0];
              const available = getAvailableStock(
                offer.product.total_stock,
                offer.product.reserved_stock,
              );
              const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
              const canIncrement = offer.inCartQty < maxAllowed;

              return (
                <div className="flex items-center gap-3.5 rounded-xl border border-emerald-200 bg-emerald-50/30 p-3">
                  <div className="relative shrink-0 overflow-hidden rounded-lg border border-neutral-100 bg-white">
                    <ProductImage
                      src={offer.product.image_url}
                      alt={offer.product.name}
                      className="h-20 w-20"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <span className="inline-block rounded bg-[#0F5132] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      Save {formatINR(offer.savingsPerUnit)}
                    </span>
                    <p className="mt-1 text-sm font-semibold text-neutral-900 line-clamp-2">
                      {offer.product.name}
                    </p>
                    <p className="text-xs text-neutral-500">{offer.product.pack_size}</p>
                    <div className="mt-1.5 flex items-baseline gap-1.5">
                      <span className="font-mono text-base font-bold tabular-nums text-[#0F5132]">
                        {formatINR(offer.comboPrice)}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-neutral-400 line-through">
                        {formatINR(offer.mrpPrice)}
                      </span>
                    </div>
                  </div>

                  {offer.isComboAppliedInCart && offer.inCartQty > 0 ? (
                    <div className="inline-flex h-9 shrink-0 items-center rounded-lg bg-[#0F5132] text-white">
                      <button
                        type="button"
                        onClick={() => onDecrementItem(offer.product.id)}
                        aria-label={`Decrease combo quantity of ${offer.product.name}`}
                        className="flex h-9 w-8 items-center justify-center rounded-l-lg hover:bg-[#0B3D26]"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="min-w-[24px] text-center font-display text-sm font-bold tabular-nums">
                        {offer.inCartQty}
                      </span>
                      <button
                        type="button"
                        disabled={!canIncrement}
                        onClick={() => onAddComboItem(offer.product)}
                        aria-label={`Increase combo quantity of ${offer.product.name}`}
                        className="flex h-9 w-8 items-center justify-center rounded-r-lg hover:bg-[#0B3D26] disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAddComboItem(offer.product)}
                      aria-label={`Add ${offer.product.name} combo at ${formatINR(offer.comboPrice)}`}
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[#0F5132] bg-white px-4 text-xs font-bold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white active:scale-[0.98]"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>ADD</span>
                    </button>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {offers.map((offer) => {
                const available = getAvailableStock(
                  offer.product.total_stock,
                  offer.product.reserved_stock,
                );
                const maxAllowed = Math.min(MAX_PER_PRODUCT, available);
                const canIncrement = offer.inCartQty < maxAllowed;
                const isAdded = offer.isComboAppliedInCart && offer.inCartQty > 0;

                return (
                  <div
                    key={offer.product.id}
                    className={`flex flex-col justify-between rounded-xl border p-2.5 transition-colors ${
                      isAdded
                        ? 'border-emerald-300 bg-emerald-50/35'
                        : 'border-neutral-200 bg-white'
                    }`}
                  >
                    <div>
                      <div className="relative overflow-hidden rounded-lg border border-neutral-100 bg-neutral-50">
                        <ProductImage
                          src={offer.product.image_url}
                          alt={offer.product.name}
                          className="aspect-[4/3] w-full"
                        />
                        <span className="absolute top-1.5 left-1.5 rounded bg-[#0F5132] px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                          Save {formatINR(offer.savingsPerUnit)}
                        </span>
                      </div>

                      <h3 className="mt-2 text-xs sm:text-sm font-semibold leading-snug text-neutral-900 line-clamp-2 min-h-[2.25rem]">
                        {offer.product.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-neutral-500">
                        {offer.product.pack_size}
                      </p>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-1.5">
                      <div className="flex flex-col leading-tight">
                        <span className="font-mono text-sm font-bold tabular-nums text-[#0F5132]">
                          {formatINR(offer.comboPrice)}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-neutral-400 line-through">
                          {formatINR(offer.mrpPrice)}
                        </span>
                      </div>

                      {isAdded ? (
                        <div className="inline-flex h-8 shrink-0 items-center rounded-lg bg-[#0F5132] text-white">
                          <button
                            type="button"
                            onClick={() => onDecrementItem(offer.product.id)}
                            aria-label={`Decrease combo quantity of ${offer.product.name}`}
                            className="flex h-8 w-7 items-center justify-center rounded-l-lg hover:bg-[#0B3D26]"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-[18px] text-center font-display text-xs font-bold tabular-nums">
                            {offer.inCartQty}
                          </span>
                          <button
                            type="button"
                            disabled={!canIncrement}
                            onClick={() => onAddComboItem(offer.product)}
                            aria-label={`Increase combo quantity of ${offer.product.name}`}
                            className="flex h-8 w-7 items-center justify-center rounded-r-lg hover:bg-[#0B3D26] disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onAddComboItem(offer.product)}
                          aria-label={`Add ${offer.product.name} combo at ${formatINR(offer.comboPrice)}`}
                          className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-[#0F5132] bg-white px-2.5 text-xs font-bold text-[#0F5132] transition-colors hover:bg-[#0F5132] hover:text-white active:scale-[0.98]"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          <span>ADD</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
