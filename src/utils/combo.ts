import type { Product } from '../types/database';
import { getAvailableStock } from './format';

export function getProductRegularPrice(product: Product): number {
  return Math.max(0, Number(product.selling_price) || 0);
}

export function getProductComboMrp(product: Product): number {
  const mrp = Number(product.combo_mrp);
  if (Number.isFinite(mrp) && mrp > 0) return mrp;
  return getProductRegularPrice(product);
}

export function getProductComboPrice(product: Product): number | null {
  if (product.combo_price === null || product.combo_price === undefined) return null;
  const parsed = Number(product.combo_price);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function isComboConfigured(product: Product): boolean {
  if (!product.is_combo_eligible) return false;
  const comboPrice = getProductComboPrice(product);
  if (comboPrice === null) return false;
  return comboPrice < getProductComboMrp(product);
}

export function doesProductQualifyCombo(candidate: Product, comboProduct: Product): boolean {
  if (candidate.id === comboProduct.id) return false;
  const condType = comboProduct.combo_condition_type ?? 'any';
  if (condType === 'any') return true;
  if (condType === 'category') {
    const targetCategory = (comboProduct.combo_condition_category ?? '').trim().toLowerCase();
    const candidateCategory = (candidate.category_id ?? '').trim().toLowerCase();
    return Boolean(targetCategory && candidateCategory && targetCategory === candidateCategory);
  }
  if (condType === 'product') {
    const ids = comboProduct.combo_condition_product_ids ?? [];
    return ids.includes(candidate.id);
  }
  return false;
}

export function getComboConditionLabel(
  comboProduct: Product,
  allProducts: Product[],
): string {
  const condType = comboProduct.combo_condition_type ?? 'any';
  if (condType === 'category' && comboProduct.combo_condition_category?.trim()) {
    return `any ${comboProduct.combo_condition_category.trim()} item`;
  }
  if (condType === 'product') {
    const ids = comboProduct.combo_condition_product_ids ?? [];
    const names = ids
      .map((id) => allProducts.find((p) => p.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names[0]} or ${names.length - 1} more`;
    return 'a qualifying item';
  }
  return 'any regular item';
}

export interface EvaluatedCartEntry {
  product: Product;
  qty: number;
  isComboConfigured: boolean;
  isOptedInCombo: boolean;
  isComboApplied: boolean;
  regularUnitPrice: number;
  mrpUnitPrice: number;
  effectiveUnitPrice: number;
  savingsPerUnit: number;
  totalSavings: number;
  lineMrpTotal: number;
  linePayableTotal: number;
  qualifiedByProductId: string | null;
  qualifiedByProductName: string | null;
  conditionLabel: string;
}

export interface UnlockedComboOffer {
  product: Product;
  comboPrice: number;
  mrpPrice: number;
  savingsPerUnit: number;
  unlockedByProduct: Product;
  inCartQty: number;
  isComboAppliedInCart: boolean;
}

export interface CartComboEvaluation {
  entries: EvaluatedCartEntry[];
  entryMap: Record<string, EvaluatedCartEntry>;
  regularEntries: EvaluatedCartEntry[];
  appliedComboEntries: EvaluatedCartEntry[];
  unlockedOffers: UnlockedComboOffer[];
  offersByQualifyingProductId: Record<string, UnlockedComboOffer[]>;
  regularQualifyingProducts: Product[];
  totalItems: number;
  totalMrpAmount: number;
  totalPayableAmount: number;
  totalComboSavings: number;
}

export function evaluateCartCombos(
  products: Product[],
  cartQuantities: Record<string, number>,
  comboOptInIds: Record<string, boolean>,
): CartComboEvaluation {
  const productMap = new Map(products.map((p) => [p.id, p]));

  const rawEntries = Object.entries(cartQuantities)
    .filter(([, qty]) => qty > 0)
    .map(([productId, qty]) => {
      const product = productMap.get(productId);
      return product ? { product, qty } : null;
    })
    .filter((e): e is { product: Product; qty: number } => e !== null);

  // Regular items in cart are items not opted-in as combo add-ons
  const rawRegularEntries = rawEntries.filter(
    ({ product }) => !(isComboConfigured(product) && Boolean(comboOptInIds[product.id])),
  );
  const regularQualifyingProducts = rawRegularEntries.map((e) => e.product);

  const entries: EvaluatedCartEntry[] = rawEntries.map(({ product, qty }) => {
    const comboReady = isComboConfigured(product);
    const optedIn = comboReady && Boolean(comboOptInIds[product.id]);
    const regularUnitPrice = getProductRegularPrice(product);
    const mrpUnitPrice = comboReady ? getProductComboMrp(product) : regularUnitPrice;
    const comboUnitPrice = getProductComboPrice(product);

    let qualifyingProduct: Product | null = null;
    if (optedIn && comboUnitPrice !== null && comboUnitPrice < mrpUnitPrice) {
      qualifyingProduct =
        regularQualifyingProducts.find((candidate) => doesProductQualifyCombo(candidate, product)) ??
        null;
    }

    const isComboApplied = Boolean(optedIn && qualifyingProduct && comboUnitPrice !== null);
    const effectiveUnitPrice = isComboApplied ? comboUnitPrice! : regularUnitPrice;
    const baseDisplayMrp = isComboApplied ? mrpUnitPrice : regularUnitPrice;
    const savingsPerUnit = isComboApplied
      ? Math.max(0, baseDisplayMrp - effectiveUnitPrice)
      : 0;

    return {
      product,
      qty,
      isComboConfigured: comboReady,
      isOptedInCombo: optedIn,
      isComboApplied,
      regularUnitPrice,
      mrpUnitPrice: baseDisplayMrp,
      effectiveUnitPrice,
      savingsPerUnit,
      totalSavings: savingsPerUnit * qty,
      lineMrpTotal: baseDisplayMrp * qty,
      linePayableTotal: effectiveUnitPrice * qty,
      qualifiedByProductId: qualifyingProduct?.id ?? null,
      qualifiedByProductName: qualifyingProduct?.name ?? null,
      conditionLabel: getComboConditionLabel(product, products),
    };
  });

  const entryMap: Record<string, EvaluatedCartEntry> = {};
  for (const entry of entries) {
    entryMap[entry.product.id] = entry;
  }

  const appliedComboEntries = entries.filter((e) => e.isComboApplied);
  const regularEntries = entries.filter((e) => !e.isComboApplied);

  const unlockedOffers: UnlockedComboOffer[] = [];
  const offersByQualifyingProductId: Record<string, UnlockedComboOffer[]> = {};

  if (regularQualifyingProducts.length > 0) {
    for (const product of products) {
      if (!product.is_active) continue;
      if (!isComboConfigured(product)) continue;
      const available = getAvailableStock(product.total_stock, product.reserved_stock);
      if (available <= 0) continue;

      const comboPrice = getProductComboPrice(product);
      const mrpPrice = getProductComboMrp(product);
      if (comboPrice === null || comboPrice >= mrpPrice) continue;

      const unlockedByProduct = regularQualifyingProducts.find((candidate) =>
        doesProductQualifyCombo(candidate, product),
      );
      if (!unlockedByProduct) continue;

      const existingEntry = entryMap[product.id];
      const offer: UnlockedComboOffer = {
        product,
        comboPrice,
        mrpPrice,
        savingsPerUnit: Math.max(0, mrpPrice - comboPrice),
        unlockedByProduct,
        inCartQty: existingEntry?.qty ?? 0,
        isComboAppliedInCart: Boolean(existingEntry?.isComboApplied),
      };
      unlockedOffers.push(offer);

      if (!offersByQualifyingProductId[unlockedByProduct.id]) {
        offersByQualifyingProductId[unlockedByProduct.id] = [];
      }
      offersByQualifyingProductId[unlockedByProduct.id].push(offer);
    }
  }

  const totalItems = entries.reduce((sum, e) => sum + e.qty, 0);
  const totalMrpAmount = entries.reduce((sum, e) => sum + e.lineMrpTotal, 0);
  const totalPayableAmount = entries.reduce((sum, e) => sum + e.linePayableTotal, 0);
  const totalComboSavings = Math.max(0, totalMrpAmount - totalPayableAmount);

  return {
    entries,
    entryMap,
    regularEntries,
    appliedComboEntries,
    unlockedOffers,
    offersByQualifyingProductId,
    regularQualifyingProducts,
    totalItems,
    totalMrpAmount,
    totalPayableAmount,
    totalComboSavings,
  };
}
