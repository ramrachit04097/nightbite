import { useState } from 'react';
import { AlertCircle, Plus, SlidersHorizontal, X } from 'lucide-react';
import type { Product } from '../../types/database';
import { extractErrorMessage, getAvailableStock } from '../../utils/format';

interface AdminInventoryPanelProps {
  products: Product[];
  onUpdateStock: (productId: string, opts: { delta?: number; newTotal?: number }) => Promise<void>;
}

type InventoryFilter = 'ALL' | 'LOW' | 'OUT' | 'RESERVED';

export function AdminInventoryPanel({ products, onUpdateStock }: AdminInventoryPanelProps) {
  const [filter, setFilter] = useState<InventoryFilter>('ALL');
  const [modalState, setModalState] = useState<{
    product: Product;
    mode: 'add' | 'set';
  } | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredProducts = products.filter((p) => {
    const available = getAvailableStock(p.total_stock, p.reserved_stock);
    if (filter === 'LOW') return available > 0 && available <= 5;
    if (filter === 'OUT') return available === 0;
    if (filter === 'RESERVED') return p.reserved_stock > 0;
    return true;
  });

  const openModal = (product: Product, mode: 'add' | 'set') => {
    setError(null);
    setModalState({ product, mode });
    setAmountInput(mode === 'add' ? '20' : String(product.total_stock));
  };

  const handleSubmit = async () => {
    if (!modalState) return;
    const val = Number(amountInput);
    if (!Number.isInteger(val) || (modalState.mode === 'add' ? val <= 0 : val < 0)) {
      setError('Enter a valid whole number.');
      return;
    }

    if (modalState.mode === 'set' && val < modalState.product.reserved_stock) {
      setError(
        `Total stock cannot be less than reserved stock (${modalState.product.reserved_stock}).`,
      );
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (modalState.mode === 'add') {
        await onUpdateStock(modalState.product.id, { delta: val });
      } else {
        await onUpdateStock(modalState.product.id, { newTotal: val });
      }
      setModalState(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update stock.'));
    } finally {
      setSubmitting(false);
    }
  };

  const filterButtons: { id: InventoryFilter; label: string }[] = [
    { id: 'ALL', label: 'All Products' },
    { id: 'LOW', label: 'Low Stock (≤ 5)' },
    { id: 'OUT', label: 'Out of Stock' },
    { id: 'RESERVED', label: 'With Reservations' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-900">
            Inventory Ledger
          </h2>
          <p className="text-xs text-neutral-500">
            Available Stock = Total Stock − Reserved Stock. Active reservations are always protected.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-1">
          {filterButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilter(btn.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === btn.id
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3 text-right">Total Stock</th>
              <th className="px-4 py-3 text-right">Reserved</th>
              <th className="px-4 py-3 text-right">Available</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-sm text-neutral-500">
                  No products match this inventory filter.
                </td>
              </tr>
            ) : (
              filteredProducts.map((product) => {
                const available = getAvailableStock(product.total_stock, product.reserved_stock);
                return (
                  <tr key={product.id} className="hover:bg-neutral-50/70">
                    <td className="px-4 py-3">
                      <span className="font-medium text-neutral-900">{product.name}</span>
                      <span className="ml-2 text-xs text-neutral-500">{product.pack_size}</span>
                      {!product.is_active && (
                        <span className="ml-2 text-[11px] text-neutral-400">· Inactive</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sm tabular-nums text-neutral-900">
                      {product.total_stock}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sm tabular-nums text-amber-700">
                      {product.reserved_stock}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-sm font-bold tabular-nums ${
                        available === 0
                          ? 'text-red-700'
                          : available <= 5
                            ? 'text-amber-700'
                            : 'text-[#0F5132]'
                      }`}
                    >
                      {available}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openModal(product, 'add')}
                          className="inline-flex h-8 items-center gap-1 rounded border border-[#0F5132] bg-white px-2.5 text-xs font-semibold text-[#0F5132] hover:bg-[#0F5132] hover:text-white"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Stock</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openModal(product, 'set')}
                          className="inline-flex h-8 items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Update</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modalState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-neutral-900">
                {modalState.mode === 'add'
                  ? `Add Stock · ${modalState.product.name}`
                  : `Update Total Stock · ${modalState.product.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalState(null)}
                aria-label="Close"
                className="text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-neutral-500">
              Current total: <strong className="font-mono">{modalState.product.total_stock}</strong> ·
              Reserved: <strong className="font-mono">{modalState.product.reserved_stock}</strong>
            </p>

            {error && (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="mt-4">
              <label className="block text-xs font-medium text-neutral-700">
                {modalState.mode === 'add' ? 'Packets to Add' : 'New Total Stock'}
              </label>
              <input
                type="number"
                min={modalState.mode === 'add' ? 1 : modalState.product.reserved_stock}
                step="1"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalState(null)}
                disabled={submitting}
                className="h-9 rounded-md border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="h-9 rounded-md bg-[#0F5132] px-4 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
