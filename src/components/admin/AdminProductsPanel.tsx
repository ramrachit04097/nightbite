import { useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertCircle, Edit2, Loader2, Plus, Upload, X } from 'lucide-react';
import type { Product } from '../../types/database';
import type { ProductUpsertPayload } from '../../services/nightbiteApi';
import { extractErrorMessage, formatINR, getAvailableStock } from '../../utils/format';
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
                          <p className="font-medium text-neutral-900 truncate max-w-[200px]">
                            {product.name}
                          </p>
                          {product.description && (
                            <p className="text-xs text-neutral-500 truncate max-w-[200px]">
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
  onClose: () => void;
  onUploadImage: (file: File) => Promise<string>;
  onSave: (payload: ProductUpsertPayload) => Promise<void>;
}

function ProductFormModal({
  product,
  onClose,
  onUploadImage,
  onSave,
}: ProductFormModalProps) {
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [packSize, setPackSize] = useState(product?.pack_size ?? '');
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

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleOriginalPriceChange = (val: string) => {
    setOriginalPrice(val);
    if (!sellingManuallyEdited) {
      const parsed = Number(val);
      if (val.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
        setSellingPrice(String(parsed + 5));
      } else {
        setSellingPrice('');
      }
    }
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

    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        pack_size: packSize.trim(),
        image_url: imageUrl.trim() || null,
        original_price: orig,
        selling_price: sell,
        total_stock: stock,
        is_active: isActive,
      });
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not save product.'));
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className="my-8 w-full max-w-lg rounded-lg border border-neutral-200 bg-white p-6">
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
                onChange={(e) => {
                  setSellingManuallyEdited(true);
                  setSellingPrice(e.target.value);
                }}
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
