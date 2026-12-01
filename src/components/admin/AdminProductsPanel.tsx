import { useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertCircle, Edit2, Loader2, Plus, Tag, Upload, X } from 'lucide-react';
import type { ComboConditionType, Product } from '../../types/database';
import type { ProductUpsertPayload } from '../../services/nightbiteApi';
import { extractErrorMessage, formatINR, getAvailableStock } from '../../utils/format';
import { getProductComboMrp, isComboConfigured } from '../../utils/combo';
import { ConfirmDialog } from '../ConfirmDialog';
import { ProductImage } from '../ProductImage';

interface AdminProductsPanelProps {
  products: Product[];
  onCreateProduct: (payload: ProductUpsertPayload) => Promise<void>;
  onUpdateProduct: (productId: string, payload: Partial<ProductUpsertPayload>) => Promise<void>;
  onUploadImage: (file: File) => Promise<string>;
}

export function AdminProductsPanel({
  products,
  onCreateProduct,
  onUpdateProduct,
  onUploadImage,
}: AdminProductsPanelProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [toggleTarget, setToggleTarget] = useState<Product | null>(null);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openAddModal = () => {
    setEditingProduct(null);
    setModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setModalOpen(true);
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
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-neutral-900">
            Product Catalog
          </h2>
          <p className="text-xs text-neutral-500">
            Add snacks, upload photos, and adjust pricing. Historical orders keep their original prices.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex h-10 items-center gap-1.5 rounded-md bg-[#0F5132] px-4 text-xs font-semibold text-white hover:bg-[#0B3D26] shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Product</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {products.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white py-12 text-center text-sm text-neutral-500">
          No products added yet. Click &ldquo;Add Product&rdquo; to list your first snack.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500">
              <tr>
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
              {products.map((product) => {
                const available = getAvailableStock(product.total_stock, product.reserved_stock);
                return (
                  <tr key={product.id} className="hover:bg-neutral-50/70">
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
