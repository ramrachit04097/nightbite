import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit2,
  IndianRupee,
  Loader2,
  Plus,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import type {
  BulkPriceAdjustmentResult,
  ComboConditionType,
  Product,
} from '../../types/database';
import type { ProductUpsertPayload } from '../../services/nightbiteApi';
import { extractErrorMessage, formatINR, getAvailableStock } from '../../utils/format';
import { getProductComboMrp, isComboConfigured } from '../../utils/combo';
import { ConfirmDialog } from '../ConfirmDialog';
import { ProductImage } from '../ProductImage';

interface AdminProductsPanelProps {
  products: Product[];
  onCreateProduct: (payload: ProductUpsertPayload) => Promise<void>;
  onUpdateProduct: (productId: string, payload: Partial<ProductUpsertPayload>) => Promise<void>;
  onBulkAdjustPrices: (
    productIds: string[],
    amount: number,
    idempotencyKey: string,
  ) => Promise<BulkPriceAdjustmentResult>;
  onUploadImage: (file: File) => Promise<string>;
}

export function AdminProductsPanel({
  products,
  onCreateProduct,
  onUpdateProduct,
  onBulkAdjustPrices,
  onUploadImage,
}: AdminProductsPanelProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [toggleTarget, setToggleTarget] = useState<Product | null>(null);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() => new Set());
  const [adjustModalKey, setAdjustModalKey] = useState<string | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  type ProductFilter = 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'RESERVED' | 'OUT_OF_STOCK';
  const [productFilter, setProductFilter] = useState<ProductFilter>('ALL');

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const available = getAvailableStock(p.total_stock, p.reserved_stock);
      if (productFilter === 'IN_STOCK') return available > 0;
      if (productFilter === 'LOW_STOCK') return available > 0 && available <= 5;
      if (productFilter === 'RESERVED') return p.reserved_stock > 0;
      if (productFilter === 'OUT_OF_STOCK') return available === 0;
      return true;
    });
  }, [products, productFilter]);

  const productFilters: { id: ProductFilter; label: string; count: number }[] = [
    { id: 'ALL', label: 'All Products', count: products.length },
    {
      id: 'IN_STOCK',
      label: 'In Stock',
      count: products.filter((p) => getAvailableStock(p.total_stock, p.reserved_stock) > 0).length,
    },
    {
      id: 'LOW_STOCK',
      label: 'Low Stock',
      count: products.filter((p) => {
        const avail = getAvailableStock(p.total_stock, p.reserved_stock);
        return avail > 0 && avail <= 5;
      }).length,
    },
    {
      id: 'RESERVED',
      label: 'Reserved',
      count: products.filter((p) => p.reserved_stock > 0).length,
    },
    {
      id: 'OUT_OF_STOCK',
      label: 'Out of Stock',
      count: products.filter((p) => getAvailableStock(p.total_stock, p.reserved_stock) === 0).length,
    },
  ];

  const productIdsSet = useMemo(() => new Set(products.map((p) => p.id)), [products]);
  const selectedIds = useMemo(() => {
    const next = new Set<string>();
    for (const id of rawSelectedIds) {
      if (productIdsSet.has(id)) next.add(id);
    }
    return next;
  }, [rawSelectedIds, productIdsSet]);

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.has(p.id)),
    [products, selectedIds],
  );

  const filteredProductIdsSet = useMemo(
    () => new Set(filteredProducts.map((p) => p.id)),
    [filteredProducts],
  );
  const filteredSelectedCount = useMemo(() => {
    let count = 0;
    for (const id of selectedIds) {
      if (filteredProductIdsSet.has(id)) count++;
    }
    return count;
  }, [selectedIds, filteredProductIdsSet]);

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredSelectedCount === filteredProducts.length;
  const someFilteredSelected =
    filteredSelectedCount > 0 && filteredSelectedCount < filteredProducts.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectAll = () => {
    setRawSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const p of filteredProducts) next.delete(p.id);
      } else {
        for (const p of filteredProducts) next.add(p.id);
      }
      return next;
    });
  };

  const toggleProductSelection = (productId: string) => {
    setRawSelectedIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        if (productIdsSet.has(id)) next.add(id);
      }
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const openAddModal = () => {
    setEditingProduct(null);
    setModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setModalOpen(true);
  };

  const openAdjustPriceModal = () => {
    if (selectedProducts.length === 0) return;
    setError(null);
    setSuccessNotice(null);
    setAdjustModalKey(crypto.randomUUID());
  };

  const handleToggleActive = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    setError(null);
    try {
      await onUpdateProduct(toggleTarget.id, { is_active: !toggleTarget.is_active });
      setToggleTarget(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update product status.'));
      setToggleTarget(null);
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-900">
            Product Catalog
          </h2>
          <p className="text-xs text-neutral-500">
            Select products to adjust prices in bulk, or manage catalog items. Historical orders keep their original prices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={selectedIds.size === 0}
            onClick={openAdjustPriceModal}
            title={
              selectedIds.size === 0
                ? 'Select at least one product below to adjust prices'
                : `Adjust price for ${selectedIds.size} selected ${selectedIds.size === 1 ? 'product' : 'products'}`
            }
            className={`inline-flex h-10 items-center gap-1.5 rounded-md border px-3.5 text-xs font-semibold transition-colors ${
              selectedIds.size > 0
                ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132] hover:bg-[#0F5132] hover:text-white'
                : 'border-neutral-200 bg-white text-neutral-400 cursor-not-allowed'
            }`}
          >
            <IndianRupee className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Adjust Price{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex h-10 items-center gap-1.5 rounded-md bg-[#0F5132] px-4 text-xs font-semibold text-white hover:bg-[#0B3D26]"
          >
            <Plus className="w-4 h-4" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {successNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-950"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#0F5132]" aria-hidden="true" />
            <span className="break-words">{successNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setSuccessNotice(null)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {products.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-1">
          {productFilters.map((tab) => {
            const active = productFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProductFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {tab.label}{' '}
                <span className="ml-1 font-mono text-[11px] tabular-nums text-neutral-400">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {products.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50/70 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-neutral-700 select-none">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allFilteredSelected}
                disabled={filteredProducts.length === 0}
                onChange={toggleSelectAll}
                className="h-4 w-4 rounded border-neutral-300 accent-[#0F5132]"
              />
              <span>
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected`
                  : `Select all (${filteredProducts.length})`}
              </span>
            </label>

            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setRawSelectedIds(new Set())}
                className="text-xs font-medium text-neutral-500 hover:text-neutral-900 underline-offset-2 hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {filteredProducts.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500">
          {products.length === 0
            ? 'No products added yet. Click "Add Product" to list your first snack.'
            : 'No products match this filter.'}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto rounded-lg border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500">
                <tr>
                  <th className="w-10 px-3 py-3">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Pack</th>
                  <th className="px-4 py-3 text-right">Canteen</th>
                  <th className="px-4 py-3 text-right">Selling</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredProducts.map((product) => {
                  const available = getAvailableStock(product.total_stock, product.reserved_stock);
                  const isSelected = selectedIds.has(product.id);
                  return (
                    <tr
                      key={product.id}
                      className={isSelected ? 'bg-emerald-50/40 hover:bg-emerald-50/60' : 'hover:bg-neutral-50/70'}
                    >
                      <td className="px-3 py-3 align-middle">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleProductSelection(product.id)}
                          aria-label={`Select ${product.name}`}
                          className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-[#0F5132]"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <ProductImage
                            src={product.image_url}
                            alt={product.name}
                            compact
                            className="h-10 w-10 shrink-0 rounded border border-neutral-200"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-medium text-neutral-900 truncate max-w-[200px]">
                                {product.name}
                              </p>
                              {isComboConfigured(product) && (
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F5132]">
                                  <Tag className="w-2.5 h-2.5" aria-hidden="true" />
                                  <span>
                                    Combo {formatINR(Number(product.combo_price))} (MRP{' '}
                                    {formatINR(getProductComboMrp(product))})
                                  </span>
                                </span>
                              )}
                            </div>
                            {(product.category_id || product.description) && (
                              <p className="text-xs text-neutral-500 truncate max-w-[240px]">
                                {product.category_id ? `${product.category_id} · ` : ''}
                                {product.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-neutral-600">{product.pack_size}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-500">
                        {formatINR(product.original_price)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums text-neutral-900">
                        {formatINR(product.selling_price)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-900">
                        {available}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">
                        <span className={product.is_active ? 'text-[#0F5132]' : 'text-neutral-400'}>
                          {product.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(product)}
                            className="inline-flex h-8 items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setToggleTarget(product)}
                            className="inline-flex h-8 items-center rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                          >
                            {product.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Product Cards */}
          <div className="space-y-2.5 md:hidden">
            {filteredProducts.map((product) => {
              const available = getAvailableStock(product.total_stock, product.reserved_stock);
              const isSelected = selectedIds.has(product.id);
              return (
                <div
                  key={product.id}
                  className={`rounded-lg border p-3 transition-colors ${
                    isSelected
                      ? 'border-[#0F5132] bg-emerald-50/40'
                      : 'border-neutral-200 bg-white'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleProductSelection(product.id)}
                      aria-label={`Select ${product.name}`}
                      className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-neutral-300 accent-[#0F5132]"
                    />
                    <ProductImage
                      src={product.image_url}
                      alt={product.name}
                      compact
                      className="h-11 w-11 shrink-0 rounded border border-neutral-200"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-neutral-900 leading-snug break-words">
                          {product.name}
                        </p>
                        <span
                          className={`shrink-0 text-[11px] font-semibold ${
                            product.is_active ? 'text-[#0F5132]' : 'text-neutral-400'
                          }`}
                        >
                          {product.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500">
                        {product.pack_size}
                        {product.category_id ? ` · ${product.category_id}` : ''}
                      </p>
                      {isComboConfigured(product) && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F5132]">
                          <Tag className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>
                            Combo {formatINR(Number(product.combo_price))} (MRP{' '}
                            {formatINR(getProductComboMrp(product))})
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2.5">
                    <div className="flex items-center gap-3 text-xs">
                      <span className="font-mono font-bold tabular-nums text-neutral-900">
                        Selling {formatINR(product.selling_price)}
                      </span>
                      <span className="font-mono tabular-nums text-neutral-500">
                        Canteen {formatINR(product.original_price)}
                      </span>
                      <span className="font-mono tabular-nums text-neutral-600">
                        Avail {available}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(product)}
                        className="inline-flex h-8 items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setToggleTarget(product)}
                        className="inline-flex h-8 items-center rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
                      >
                        {product.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {adjustModalKey && selectedProducts.length > 0 && (
        <BulkPriceAdjustModal
          selectedProducts={selectedProducts}
          idempotencyKey={adjustModalKey}
          onClose={() => setAdjustModalKey(null)}
          onConfirm={async (signedAmount) => {
            const result = await onBulkAdjustPrices(
              selectedProducts.map((p) => p.id),
              signedAmount,
              adjustModalKey,
            );
            setAdjustModalKey(null);
            setRawSelectedIds(new Set());
            const absAmt = Math.abs(result.adjustment_amount);
            const sign = result.adjustment_amount >= 0 ? '+' : '−';
            setSuccessNotice(
              `Updated selling price for ${result.updated_count} ${
                result.updated_count === 1 ? 'product' : 'products'
              } (${sign}${formatINR(absAmt)} each).`,
            );
          }}
        />
      )}

      {modalOpen && (
        <ProductFormModal
          product={editingProduct}
          allProducts={products}
          onClose={() => setModalOpen(false)}
          onUploadImage={onUploadImage}
          onSave={async (payload) => {
            if (editingProduct) {
              await onUpdateProduct(editingProduct.id, payload);
            } else {
              await onCreateProduct(payload);
            }
            setModalOpen(false);
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.is_active
            ? `Deactivate ${toggleTarget.name}?`
            : `Activate ${toggleTarget?.name}?`
        }
        description={
          toggleTarget?.is_active
            ? 'The product will be hidden from customers while preserving all past order history.'
            : 'The product will become visible to customers on the marketplace.'
        }
        confirmLabel={toggleTarget?.is_active ? 'Deactivate' : 'Activate'}
        tone={toggleTarget?.is_active ? 'danger' : 'primary'}
        loading={toggling}
        onConfirm={handleToggleActive}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}

interface ProductFormModalProps {
  product: Product | null;
  allProducts: Product[];
  onClose: () => void;
  onUploadImage: (file: File) => Promise<string>;
  onSave: (payload: ProductUpsertPayload) => Promise<void>;
}

const DEFAULT_CATEGORIES = ['Chips', 'Biscuits', 'Chocolates', 'Drinks', 'Noodles', 'Snacks'];

function ProductFormModal({
  product,
  allProducts,
  onClose,
  onUploadImage,
  onSave,
}: ProductFormModalProps) {
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [packSize, setPackSize] = useState(product?.pack_size ?? '');
  const [categoryId, setCategoryId] = useState(product?.category_id ?? '');
  const [originalPrice, setOriginalPrice] = useState(
    product ? String(product.original_price) : '',
  );
  const [sellingPrice, setSellingPrice] = useState(
    product ? String(product.selling_price) : '',
  );
  const [sellingManuallyEdited, setSellingManuallyEdited] = useState(Boolean(product));
  const [totalStock, setTotalStock] = useState(product ? String(product.total_stock) : '20');
  const [imageUrl, setImageUrl] = useState<string>(product?.image_url ?? '');
  const [isActive, setIsActive] = useState<boolean>(product?.is_active ?? true);

  // Combo Offer Configuration
  const [isComboEligible, setIsComboEligible] = useState<boolean>(
    Boolean(product?.is_combo_eligible),
  );
  const [comboMrp, setComboMrp] = useState<string>(
    product?.combo_mrp
      ? String(product.combo_mrp)
      : product
        ? String(product.selling_price)
        : '',
  );
  const [comboMrpManuallyEdited, setComboMrpManuallyEdited] = useState(
    Boolean(product?.combo_mrp),
  );
  const [comboPrice, setComboPrice] = useState<string>(
    product?.combo_price !== null && product?.combo_price !== undefined
      ? String(product.combo_price)
      : '',
  );
  const [comboConditionType, setComboConditionType] = useState<ComboConditionType>(
    product?.combo_condition_type ?? 'any',
  );
  const [comboConditionCategory, setComboConditionCategory] = useState<string>(
    product?.combo_condition_category ?? '',
  );
  const [comboConditionProductIds, setComboConditionProductIds] = useState<string[]>(
    product?.combo_condition_product_ids ?? [],
  );

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existingCategories = Array.from(
    new Set(
      [
        ...DEFAULT_CATEGORIES,
        ...allProducts.map((p) => p.category_id?.trim()).filter((c): c is string => Boolean(c)),
      ].map((c) => c.trim()),
    ),
  );

  const candidateQualifyingProducts = allProducts.filter((p) => p.id !== product?.id);

  const handleOriginalPriceChange = (val: string) => {
    setOriginalPrice(val);
    if (!sellingManuallyEdited) {
      const parsed = Number(val);
      if (val.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
        const nextSelling = String(parsed + 5);
        setSellingPrice(nextSelling);
        if (!comboMrpManuallyEdited) {
          setComboMrp(nextSelling);
        }
      } else {
        setSellingPrice('');
        if (!comboMrpManuallyEdited) {
          setComboMrp('');
        }
      }
    }
  };

  const handleSellingPriceChange = (val: string) => {
    setSellingManuallyEdited(true);
    setSellingPrice(val);
    if (!comboMrpManuallyEdited) {
      setComboMrp(val);
    }
  };

  const handleToggleQualifyingProduct = (id: string) => {
    setComboConditionProductIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const url = await onUploadImage(file);
      setImageUrl(url);
    } catch (err) {
      setError(extractErrorMessage(err, 'Image upload failed.'));
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const orig = Number(originalPrice);
    const sell = Number(sellingPrice);
    const stock = Number(totalStock);

    if (!name.trim() || !packSize.trim()) {
      setError('Product name and pack size are required.');
      return;
    }
    if (!Number.isFinite(orig) || orig < 0 || !Number.isFinite(sell) || sell < 0) {
      setError('Enter valid non-negative prices.');
      return;
    }
    if (!Number.isInteger(stock) || stock < 0) {
      setError('Stock must be a non-negative whole number.');
      return;
    }
    if (product && stock < product.reserved_stock) {
      setError(`Total stock cannot be less than reserved stock (${product.reserved_stock}).`);
      return;
    }

    let parsedComboMrp: number | null = null;
    let parsedComboPrice: number | null = null;

    if (isComboEligible) {
      parsedComboMrp = comboMrp.trim() ? Number(comboMrp) : sell;
      parsedComboPrice = Number(comboPrice);

      if (!Number.isFinite(parsedComboMrp) || parsedComboMrp <= 0) {
        setError('Enter a valid positive MRP for the combo offer.');
        return;
      }
      if (!Number.isFinite(parsedComboPrice) || parsedComboPrice < 0) {
        setError('Enter a valid non-negative combo price.');
        return;
      }
      if (parsedComboPrice >= parsedComboMrp) {
        setError('Combo price must be lower than the product MRP.');
        return;
      }
      if (comboConditionType === 'category' && !comboConditionCategory.trim()) {
        setError('Enter or select a qualifying category for this combo offer.');
        return;
      }
      if (comboConditionType === 'product' && comboConditionProductIds.length === 0) {
        setError('Select at least one qualifying product for this combo offer.');
        return;
      }
    }

    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        pack_size: packSize.trim(),
        category_id: categoryId.trim() || null,
        image_url: imageUrl.trim() || null,
        original_price: orig,
        selling_price: sell,
        total_stock: stock,
        is_active: isActive,
        is_combo_eligible: isComboEligible,
        combo_mrp: isComboEligible ? parsedComboMrp : null,
        combo_price: isComboEligible ? parsedComboPrice : null,
        combo_condition_type: isComboEligible ? comboConditionType : 'any',
        combo_condition_category:
          isComboEligible && comboConditionType === 'category'
            ? comboConditionCategory.trim()
            : null,
        combo_condition_product_ids:
          isComboEligible && comboConditionType === 'product' ? comboConditionProductIds : [],
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not save product.'));
      setSaving(false);
    }
  };

  const previewMrp = comboMrp.trim() ? Number(comboMrp) : Number(sellingPrice);
  const previewCombo = comboPrice.trim() ? Number(comboPrice) : NaN;
  const previewSavings =
    Number.isFinite(previewMrp) && Number.isFinite(previewCombo) && previewMrp > previewCombo
      ? previewMrp - previewCombo
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="my-8 w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
          <h3 className="font-display text-base font-bold text-neutral-900">
            {product ? `Edit ${product.name}` : 'Add Product'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Image Upload */}
          <div>
            <label className="block text-xs font-medium text-neutral-700">
              Product Photograph
            </label>
            <div className="mt-1.5 flex items-center gap-4">
              <ProductImage
                src={imageUrl || null}
                alt={name || 'Product'}
                compact
                className="h-16 w-16 shrink-0 rounded-md border border-neutral-200"
              />
              <div className="flex-1 space-y-2">
                <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                  {uploading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    onChange={handleFileChange}
                    disabled={uploading}
                    className="sr-only"
                  />
                </label>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Or paste image URL"
                  className="h-8 w-full rounded border border-neutral-200 px-2.5 text-xs text-neutral-800 focus:border-[#0F5132] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-neutral-700">Product Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Kurkure Masala Munch"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700">Pack Size</label>
              <input
                type="text"
                required
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
                placeholder="52g"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-neutral-700">
                Category (for combo rules)
              </label>
              <input
                type="text"
                list="nightbite-product-categories"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                placeholder="e.g. Chips, Biscuits, Drinks"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm focus:border-[#0F5132] focus:outline-none"
              />
              <datalist id="nightbite-product-categories">
                {existingCategories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Crunchy masala corn puffs"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-neutral-700">
                Canteen Price (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={originalPrice}
                onChange={(e) => handleOriginalPriceChange(e.target.value)}
                placeholder="20"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700">
                Selling Price (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={sellingPrice}
                onChange={(e) => handleSellingPriceChange(e.target.value)}
                placeholder="25"
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700">
                Total Stock
              </label>
              <input
                type="number"
                min={product?.reserved_stock ?? 0}
                step="1"
                required
                value={totalStock}
                onChange={(e) => setTotalStock(e.target.value)}
                className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-3 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
              />
            </div>
          </div>

          {/* Blinkit-Style Combo Offer Controls */}
          <div className="rounded-lg border border-neutral-200 bg-neutral-50/70 p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="block text-xs font-semibold text-neutral-900">
                  Enable Combo Add-on Offer
                </span>
                <span className="block text-[11px] text-neutral-500">
                  Offer this item at a discounted price when bundled with a qualifying product.
                </span>
              </div>
              <input
                type="checkbox"
                checked={isComboEligible}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIsComboEligible(checked);
                  if (checked && !comboMrp.trim() && sellingPrice.trim()) {
                    setComboMrp(sellingPrice);
                  }
                }}
                className="h-4 w-4 shrink-0 rounded border-neutral-300 accent-[#0F5132]"
              />
            </label>

            {isComboEligible && (
              <div className="border-t border-neutral-200 pt-3 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-700">
                      MRP (₹)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required={isComboEligible}
                      value={comboMrp}
                      onChange={(e) => {
                        setComboMrpManuallyEdited(true);
                        setComboMrp(e.target.value);
                      }}
                      placeholder={sellingPrice || '20'}
                      className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-700">
                      Combo Price (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required={isComboEligible}
                      value={comboPrice}
                      onChange={(e) => setComboPrice(e.target.value)}
                      placeholder="15"
                      className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 font-mono text-sm focus:border-[#0F5132] focus:outline-none"
                    />
                  </div>
                </div>

                {previewSavings > 0 && (
                  <p className="text-[11px] font-semibold text-[#0F5132]">
                    Students see: <span className="line-through text-neutral-400">{formatINR(previewMrp)}</span>{' '}
                    <span>{formatINR(previewCombo)}</span> · Save {formatINR(previewSavings)}
                  </p>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-neutral-700 mb-1.5">
                    Qualifying Condition
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 rounded-md border border-neutral-200 bg-white p-1">
                    {(
                      [
                        { id: 'any', label: 'Any Item' },
                        { id: 'category', label: 'Category' },
                        { id: 'product', label: 'Products' },
                      ] as { id: ComboConditionType; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setComboConditionType(opt.id)}
                        className={`rounded px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                          comboConditionType === opt.id
                            ? 'bg-[#0F5132] text-white'
                            : 'text-neutral-600 hover:text-neutral-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {comboConditionType === 'category' && (
                  <div>
                    <label className="block text-[11px] font-medium text-neutral-700">
                      Qualifying Category Name
                    </label>
                    <input
                      type="text"
                      list="nightbite-product-categories"
                      value={comboConditionCategory}
                      onChange={(e) => setComboConditionCategory(e.target.value)}
                      placeholder="e.g. Chips"
                      className="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-xs focus:border-[#0F5132] focus:outline-none"
                    />
                    <p className="mt-1 text-[10px] text-neutral-500">
                      Unlocked when a regular item from this category is in the cart.
                    </p>
                  </div>
                )}

                {comboConditionType === 'product' && (
                  <div>
                    <span className="block text-[11px] font-medium text-neutral-700 mb-1">
                      Select Qualifying Products ({comboConditionProductIds.length} selected)
                    </span>
                    {candidateQualifyingProducts.length === 0 ? (
                      <p className="text-[11px] text-neutral-500">
                        Create other products first to link specific qualifying items.
                      </p>
                    ) : (
                      <div className="max-h-32 overflow-y-auto rounded-md border border-neutral-200 bg-white divide-y divide-neutral-100">
                        {candidateQualifyingProducts.map((cand) => {
                          const checked = comboConditionProductIds.includes(cand.id);
                          return (
                            <label
                              key={cand.id}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-neutral-50"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleQualifyingProduct(cand.id)}
                                  className="h-3.5 w-3.5 rounded border-neutral-300 accent-[#0F5132]"
                                />
                                <span className="truncate text-neutral-800">{cand.name}</span>
                              </span>
                              <span className="font-mono text-[11px] text-neutral-500 shrink-0">
                                {formatINR(cand.selling_price)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-neutral-700">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-neutral-300 accent-[#0F5132]"
            />
            <span>Active (visible to students)</span>
          </label>

          <div className="flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-10 rounded-md border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#0F5132] px-5 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{product ? 'Save Changes' : 'Create Product'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

type PriceAdjustMode = 'increase' | 'decrease';

interface BulkPriceAdjustModalProps {
  selectedProducts: Product[];
  idempotencyKey: string;
  onClose: () => void;
  onConfirm: (signedAmount: number) => Promise<void>;
}

function BulkPriceAdjustModal({
  selectedProducts,
  idempotencyKey: _idempotencyKey,
  onClose,
  onConfirm,
}: BulkPriceAdjustModalProps) {
  const [mode, setMode] = useState<PriceAdjustMode>('increase');
  const [amountInput, setAmountInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const parsedAmount = amountInput.trim() === '' ? NaN : Number(amountInput);
  const roundedAmount = Number.isFinite(parsedAmount)
    ? Math.round(parsedAmount * 100) / 100
    : NaN;
  const isValidAmount =
    Number.isFinite(roundedAmount) && roundedAmount > 0 && roundedAmount <= 10000;
  const signedDelta = isValidAmount
    ? mode === 'increase'
      ? roundedAmount
      : -roundedAmount
    : 0;

  const hasNegativeResult =
    isValidAmount &&
    selectedProducts.some(
      (p) => Math.round((Number(p.selling_price) + signedDelta) * 100) / 100 < 0,
    );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || submitting) return;

    if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
      setError('Enter a valid positive amount greater than ₹0.');
      return;
    }
    if (roundedAmount > 10000) {
      setError('Adjustment amount cannot exceed ₹10,000 in a single change.');
      return;
    }
    if (hasNegativeResult) {
      setError('Decrease amount is too large — product prices cannot go below ₹0.');
      return;
    }

    setError(null);
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await onConfirm(signedDelta);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to adjust product prices.'));
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-adjust-price-title"
    >
      <div className="my-8 w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 pb-3">
          <div>
            <h3
              id="bulk-adjust-price-title"
              className="font-display text-base font-bold text-neutral-900"
            >
              Adjust Price
            </h3>
            <p className="mt-0.5 text-xs text-neutral-500">
              {selectedProducts.length}{' '}
              {selectedProducts.length === 1 ? 'product' : 'products'} selected.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Cancel price adjustment"
            className="rounded-md p-1 text-neutral-400 hover:text-neutral-700 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="space-y-3">
            <div>
              <span className="block text-xs font-medium text-neutral-700 mb-1.5">
                Adjustment Type
              </span>
              <div className="grid grid-cols-2 gap-1.5 rounded-md border border-neutral-200 bg-neutral-100 p-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setError(null);
                    setMode('increase');
                  }}
                  className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'increase'
                      ? 'bg-[#0F5132] text-white shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  Increase (+)
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setError(null);
                    setMode('decrease');
                  }}
                  className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'decrease'
                      ? 'bg-neutral-900 text-white shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  Decrease (−)
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="bulk-price-adjust-input"
                className="block text-xs font-medium text-neutral-700"
              >
                {mode === 'increase' ? 'Amount to Add (₹)' : 'Amount to Subtract (₹)'}
              </label>
              <div className="relative mt-1.5">
                <span
                  className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm font-semibold ${
                    mode === 'increase' ? 'text-[#0F5132]' : 'text-neutral-700'
                  }`}
                  aria-hidden="true"
                >
                  {mode === 'increase' ? '+ ₹' : '− ₹'}
                </span>
                <input
                  id="bulk-price-adjust-input"
                  type="number"
                  autoFocus
                  min="0.01"
                  max="10000"
                  step="0.01"
                  required
                  disabled={submitting}
                  value={amountInput}
                  onChange={(e) => {
                    setError(null);
                    setAmountInput(e.target.value);
                  }}
                  placeholder="5"
                  className="h-10 w-full rounded-md border border-neutral-300 pl-10 pr-3 font-mono text-sm font-semibold text-neutral-900 placeholder:font-normal placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none disabled:bg-neutral-50"
                />
              </div>
              <p className="mt-1 text-[11px] text-neutral-500">
                Updates customer selling price only. Canteen prices and combo offers stay unchanged.
              </p>
            </div>
          </div>

          {hasNegativeResult && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                One or more selected products would drop below ₹0. Reduce the decrease amount.
              </span>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-neutral-700">Price Change Summary</span>
              <span className="text-[11px] text-neutral-500 tabular-nums">
                {selectedProducts.length} {selectedProducts.length === 1 ? 'item' : 'items'}
              </span>
            </div>
            <div className="max-h-60 overflow-y-auto rounded-md border border-neutral-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-neutral-200 bg-neutral-50 text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 text-right font-medium">Current Price</th>
                    <th className="px-3 py-2 text-right font-medium">New Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {selectedProducts.map((product) => {
                    const currentPrice = Math.round(Number(product.selling_price) * 100) / 100;
                    const newPrice = isValidAmount
                      ? Math.round((currentPrice + signedDelta) * 100) / 100
                      : null;
                    const invalidRow = newPrice !== null && newPrice < 0;
                    return (
                      <tr key={product.id} className={invalidRow ? 'bg-red-50/50' : undefined}>
                        <td className="px-3 py-2 font-medium text-neutral-900">
                          <span className="block truncate max-w-[180px] sm:max-w-[230px]">
                            {product.name}
                          </span>
                          <span className="text-[11px] font-normal text-neutral-400">
                            {product.pack_size}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-neutral-500">
                          {formatINR(currentPrice)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {newPrice === null ? (
                            <span className="text-neutral-300">—</span>
                          ) : invalidRow ? (
                            <span className="text-red-600">Below ₹0</span>
                          ) : (
                            <span className="text-[#0F5132]">{formatINR(newPrice)}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-10 rounded-md border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !isValidAmount || hasNegativeResult}
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#0F5132] px-5 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {isValidAmount
                  ? `Confirm ${mode === 'increase' ? '+' : '−'}${formatINR(roundedAmount)}`
                  : 'Confirm Change'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
