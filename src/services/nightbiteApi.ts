import { getSupabase } from '../lib/supabase';
import {
  getStoreConfig,
  isStoreId,
  type CartItem,
  type ComboConditionType,
  type CustomerSummary,
  type Order,
  type PlaceOrderResult,
  type Product,
  type QueuePositionInfo,
  type ServerStatus,
  type StoreId,
  type StoreStatus,
} from '../types/database';
import { sortProductsByAvailability, toCanonicalStorageUrl } from '../utils/format';

function requireSupabase() {
  const client = getSupabase();
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return client;
}

function isMissingMultiStoreColumnOrRpc(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('store_id') ||
    lower.includes('get_admin_store') ||
    lower.includes('could not find the function') ||
    lower.includes('does not exist')
  );
}

// ============================================================================
// AUTHENTICATION
// ============================================================================

export async function signInAsGuest(storeId: StoreId = 'ganga_b'): Promise<string> {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();

  if (sessionData.session?.user) {
    await ensureCustomerProfile(storeId);
    return sessionData.session.user.id;
  }

  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(error?.message ?? 'Failed to start guest session.');
  }

  await ensureCustomerProfile(storeId);
  return data.user.id;
}

export async function ensureCustomerProfile(storeId: StoreId = 'ganga_b'): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('ensure_customer_profile', { p_store_id: storeId });
  if (error) {
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client.rpc('ensure_customer_profile');
      if (legacy.error) throw new Error(legacy.error.message);
      return;
    }
    throw new Error(error.message);
  }
}

export async function getAdminStore(): Promise<StoreId | null> {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session?.user) return null;

  const { data, error } = await client.rpc('get_admin_store');
  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client.rpc('is_admin');
      if (legacy.error || !legacy.data) return null;
      return 'ganga_b';
    }
    return null;
  }

  return isStoreId(data) ? data : null;
}

export async function checkIsAdmin(): Promise<boolean> {
  return (await getAdminStore()) !== null;
}

export async function signInAdmin(
  identifier: string,
  password: string,
): Promise<StoreId> {
  const client = requireSupabase();
  const trimmed = identifier.trim().toLowerCase();
  const email = trimmed.includes('@') ? trimmed : `${trimmed}@nightbite.in`;

  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? 'Invalid admin username or password.');
  }

  const adminStore = await getAdminStore();
  if (!adminStore) {
    await client.auth.signOut();
    throw new Error('This account is not authorized as a NightBite administrator.');
  }

  return adminStore;
}

export async function signOut(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.auth.signOut();
  if (error) throw new Error(error.message);
}

// ============================================================================
// SERVER STATUS & EXPIRATION
// ============================================================================

export async function getServerStatus(storeId: StoreId = 'ganga_b'): Promise<ServerStatus> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_server_status', { p_store_id: storeId });
  if (error) {
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client.rpc('get_server_status');
      if (legacy.error) throw new Error(legacy.error.message);
      return legacy.data as ServerStatus;
    }
    throw new Error(error.message);
  }
  return data as ServerStatus;
}

export async function expireOverdueOrders(): Promise<number> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('expire_overdue_orders');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export const DEFAULT_PICKUP_LOCATION = 'Hostel Room';

function getDefaultPickupLocation(storeId: StoreId): string {
  return getStoreConfig(storeId).defaultPickupLocation;
}

function parseStoreStatusPayload(
  storeId: StoreId,
  raw: Record<string, unknown> | null | undefined,
  updatedAt?: string,
): StoreStatus {
  const loc = typeof raw?.pickup_location === 'string' ? raw.pickup_location.trim() : '';
  const rawReopenAt =
    typeof raw?.reopen_at === 'string' && raw.reopen_at.trim() ? raw.reopen_at.trim() : null;
  const validReopenAt =
    rawReopenAt && !Number.isNaN(new Date(rawReopenAt).getTime()) ? rawReopenAt : null;
  const rawCloseAt =
    typeof raw?.close_at === 'string' && raw.close_at.trim() ? raw.close_at.trim() : null;
  const validCloseAt =
    rawCloseAt && !Number.isNaN(new Date(rawCloseAt).getTime()) ? rawCloseAt : null;

  return {
    store_id: storeId,
    is_open: typeof raw?.is_open === 'boolean' ? raw.is_open : true,
    closed_message: typeof raw?.closed_message === 'string' ? raw.closed_message : '',
    pickup_location: loc || getDefaultPickupLocation(storeId),
    reopen_at: validReopenAt,
    close_at: validCloseAt,
    updated_at: updatedAt,
  };
}

export async function fetchStoreStatus(storeId: StoreId = 'ganga_b'): Promise<StoreStatus> {
  const client = requireSupabase();
  const { data: rowData, error: rowError } = await client
    .from('app_settings')
    .select('value, updated_at')
    .eq('store_id', storeId)
    .eq('key', 'store_status')
    .maybeSingle();

  if (!rowError && rowData) {
    return parseStoreStatusPayload(
      storeId,
      rowData.value as Record<string, unknown> | null,
      rowData.updated_at as string | undefined,
    );
  }

  if (rowError && isMissingMultiStoreColumnOrRpc(rowError.message)) {
    if (storeId === 'ganga_b') {
      const legacy = await client
        .from('app_settings')
        .select('value, updated_at')
        .eq('key', 'store_status')
        .maybeSingle();
      if (!legacy.error && legacy.data) {
        return parseStoreStatusPayload(
          storeId,
          legacy.data.value as Record<string, unknown> | null,
          legacy.data.updated_at as string | undefined,
        );
      }
    }
    return {
      store_id: storeId,
      is_open: true,
      closed_message: '',
      pickup_location: getDefaultPickupLocation(storeId),
      reopen_at: null,
      close_at: null,
    };
  }

  const { data, error } = await client.rpc('get_store_status', { p_store_id: storeId });
  if (error) {
    if (
      error.message.includes('get_store_status') ||
      error.message.includes('app_settings') ||
      isMissingMultiStoreColumnOrRpc(error.message)
    ) {
      return {
        store_id: storeId,
        is_open: true,
        closed_message: '',
        pickup_location: getDefaultPickupLocation(storeId),
        reopen_at: null,
        close_at: null,
      };
    }
    throw new Error(error.message);
  }
  return parseStoreStatusPayload(storeId, data as Record<string, unknown> | null);
}

export async function setStoreStatusAdmin(
  storeId: StoreId,
  isOpen: boolean,
  closedMessage = '',
  reopenAt: string | null = null,
  closeAt: string | null = null,
): Promise<StoreStatus> {
  const client = requireSupabase();
  const current = await fetchStoreStatus(storeId).catch(() => ({
    store_id: storeId,
    is_open: true,
    closed_message: '',
    pickup_location: getDefaultPickupLocation(storeId),
    reopen_at: null,
    close_at: null,
  }));

  const { data, error } = await client.rpc('admin_set_store_status', {
    p_is_open: isOpen,
    p_closed_message: closedMessage,
    p_pickup_location: current.pickup_location,
    p_reopen_at: isOpen ? null : reopenAt,
    p_close_at: isOpen ? closeAt : null,
  });

  if (error) {
    const nowIso = new Date().toISOString();
    const payload = {
      is_open: isOpen,
      closed_message: isOpen ? '' : closedMessage.trim(),
      pickup_location: current.pickup_location || getDefaultPickupLocation(storeId),
      reopen_at: isOpen ? null : reopenAt,
      close_at: isOpen ? closeAt : null,
    };
    const { data: upsertData, error: upsertError } = await client
      .from('app_settings')
      .upsert(
        {
          store_id: storeId,
          key: 'store_status',
          value: payload,
          updated_at: nowIso,
        },
        { onConflict: 'store_id,key' },
      )
      .select('value, updated_at')
      .single();
    if (upsertError) throw new Error(upsertError.message);
    return parseStoreStatusPayload(
      storeId,
      upsertData?.value as Record<string, unknown> | null,
      upsertData?.updated_at as string | undefined,
    );
  }

  return parseStoreStatusPayload(storeId, data as Record<string, unknown> | null);
}

export async function setPickupLocationAdmin(
  storeId: StoreId,
  pickupLocation: string,
): Promise<StoreStatus> {
  const trimmed = pickupLocation.trim();
  if (!trimmed) {
    throw new Error('Enter a valid pickup location.');
  }

  const client = requireSupabase();
  const current = await fetchStoreStatus(storeId).catch(() => ({
    store_id: storeId,
    is_open: true,
    closed_message: '',
    pickup_location: getDefaultPickupLocation(storeId),
    reopen_at: null,
  }));

  const nowIso = new Date().toISOString();
  const payload = {
    is_open: current.is_open,
    closed_message: current.closed_message,
    pickup_location: trimmed,
    reopen_at: current.is_open ? null : current.reopen_at,
  };

  const { data, error } = await client
    .from('app_settings')
    .upsert(
      {
        store_id: storeId,
        key: 'store_status',
        value: payload,
        updated_at: nowIso,
      },
      { onConflict: 'store_id,key' },
    )
    .select('value, updated_at')
    .single();

  if (error) {
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client
        .from('app_settings')
        .upsert(
          {
            key: 'store_status',
            value: payload,
            updated_at: nowIso,
          },
          { onConflict: 'key' },
        )
        .select('value, updated_at')
        .single();
      if (legacy.error) throw new Error(legacy.error.message);
      return parseStoreStatusPayload(
        storeId,
        legacy.data?.value as Record<string, unknown> | null,
        legacy.data?.updated_at as string | undefined,
      );
    }
    throw new Error(error.message);
  }

  return parseStoreStatusPayload(
    storeId,
    data?.value as Record<string, unknown> | null,
    data?.updated_at as string | undefined,
  );
}

// ============================================================================
// PRODUCTS (CUSTOMER + ADMIN)
// ============================================================================

export async function fetchActiveProducts(storeId: StoreId = 'ganga_b'): Promise<Product[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('products')
    .select('*')
    .eq('store_id', storeId)
    .eq('is_active', true)
    .order('name', { ascending: true });

  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      if (storeId === 'ganga_b') {
        const legacy = await client
          .from('products')
          .select('*')
          .eq('is_active', true)
          .order('name', { ascending: true });
        if (legacy.error) throw new Error(legacy.error.message);
        return sortProductsByAvailability((legacy.data ?? []) as Product[]);
      }
      return [];
    }
    throw new Error(error.message);
  }
  return sortProductsByAvailability((data ?? []) as Product[]);
}

export async function fetchAllProductsAdmin(storeId: StoreId): Promise<Product[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('products')
    .select('*')
    .eq('store_id', storeId)
    .order('is_active', { ascending: false })
    .order('name', { ascending: true });

  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      if (storeId === 'ganga_b') {
        const legacy = await client
          .from('products')
          .select('*')
          .order('is_active', { ascending: false })
          .order('name', { ascending: true });
        if (legacy.error) throw new Error(legacy.error.message);
        return (legacy.data ?? []) as Product[];
      }
      return [];
    }
    throw new Error(error.message);
  }
  return (data ?? []) as Product[];
}

export interface ProductUpsertPayload {
  name: string;
  description: string;
  pack_size: string;
  image_url: string | null;
  original_price: number;
  selling_price: number;
  total_stock: number;
  is_active: boolean;
  category_id?: string | null;
  is_combo_eligible?: boolean;
  combo_price?: number | null;
  combo_mrp?: number | null;
  combo_condition_type?: ComboConditionType;
  combo_condition_category?: string | null;
  combo_condition_product_ids?: string[];
}

function isMissingComboSchemaError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('is_combo') ||
    lower.includes('combo_price') ||
    lower.includes('combo_mrp') ||
    lower.includes('combo_condition')
  );
}

export async function createProductAdmin(
  storeId: StoreId,
  payload: ProductUpsertPayload,
): Promise<Product> {
  const client = requireSupabase();
  const insertBody: Record<string, unknown> = {
    store_id: storeId,
    name: payload.name.trim(),
    description: payload.description.trim(),
    pack_size: payload.pack_size.trim(),
    image_url: payload.image_url,
    original_price: payload.original_price,
    selling_price: payload.selling_price,
    total_stock: payload.total_stock,
    reserved_stock: 0,
    is_active: payload.is_active,
    category_id: payload.category_id?.trim() || null,
    is_combo_eligible: Boolean(payload.is_combo_eligible),
    combo_price: payload.is_combo_eligible ? (payload.combo_price ?? null) : null,
    combo_mrp: payload.is_combo_eligible ? (payload.combo_mrp ?? payload.selling_price) : null,
    combo_condition_type: payload.combo_condition_type ?? 'any',
    combo_condition_category:
      payload.combo_condition_type === 'category'
        ? payload.combo_condition_category?.trim() || null
        : null,
    combo_condition_product_ids:
      payload.combo_condition_type === 'product'
        ? payload.combo_condition_product_ids ?? []
        : [],
  };

  const { data, error } = await client
    .from('products')
    .insert(insertBody)
    .select('*')
    .single();

  if (error) {
    if (isMissingComboSchemaError(error.message)) {
      if (payload.is_combo_eligible) {
        throw new Error(
          'Database update required: run supabase/migrations/015_combo_offers.sql in your Supabase SQL Editor to enable combo offers.',
        );
      }
      const {
        is_combo_eligible: _1,
        combo_price: _2,
        combo_mrp: _3,
        combo_condition_type: _4,
        combo_condition_category: _5,
        combo_condition_product_ids: _6,
        ...baseBody
      } = insertBody;
      const fallback = await client.from('products').insert(baseBody).select('*').single();
      if (fallback.error) throw new Error(fallback.error.message);
      return fallback.data as Product;
    }
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client
        .from('products')
        .insert({
          name: payload.name.trim(),
          description: payload.description.trim(),
          pack_size: payload.pack_size.trim(),
          image_url: payload.image_url,
          original_price: payload.original_price,
          selling_price: payload.selling_price,
          total_stock: payload.total_stock,
          reserved_stock: 0,
          is_active: payload.is_active,
          category_id: payload.category_id?.trim() || null,
        })
        .select('*')
        .single();
      if (legacy.error) throw new Error(legacy.error.message);
      return legacy.data as Product;
    }
    throw new Error(error.message);
  }
  return data as Product;
}

export async function updateProductAdmin(
  productId: string,
  payload: Partial<ProductUpsertPayload>,
): Promise<Product> {
  const client = requireSupabase();
  const updateBody: Record<string, unknown> = {};
  if (payload.name !== undefined) updateBody.name = payload.name.trim();
  if (payload.description !== undefined) updateBody.description = payload.description.trim();
  if (payload.pack_size !== undefined) updateBody.pack_size = payload.pack_size.trim();
  if (payload.image_url !== undefined) updateBody.image_url = payload.image_url;
  if (payload.original_price !== undefined) updateBody.original_price = payload.original_price;
  if (payload.selling_price !== undefined) updateBody.selling_price = payload.selling_price;
  if (payload.is_active !== undefined) updateBody.is_active = payload.is_active;
  if (payload.category_id !== undefined) updateBody.category_id = payload.category_id?.trim() || null;
  if (payload.is_combo_eligible !== undefined) {
    updateBody.is_combo_eligible = payload.is_combo_eligible;
    if (!payload.is_combo_eligible) {
      updateBody.combo_price = null;
      updateBody.combo_mrp = null;
    }
  }
  if (payload.combo_price !== undefined) updateBody.combo_price = payload.combo_price;
  if (payload.combo_mrp !== undefined) updateBody.combo_mrp = payload.combo_mrp;
  if (payload.combo_condition_type !== undefined) {
    updateBody.combo_condition_type = payload.combo_condition_type;
  }
  if (payload.combo_condition_category !== undefined) {
    updateBody.combo_condition_category = payload.combo_condition_category?.trim() || null;
  }
  if (payload.combo_condition_product_ids !== undefined) {
    updateBody.combo_condition_product_ids = payload.combo_condition_product_ids;
  }

  let result = await client
    .from('products')
    .update(updateBody)
    .eq('id', productId)
    .select('*')
    .single();

  if (result.error && isMissingComboSchemaError(result.error.message)) {
    if (payload.is_combo_eligible) {
      throw new Error(
        'Database update required: run supabase/migrations/015_combo_offers.sql in your Supabase SQL Editor to enable combo offers.',
      );
    }
    const {
      is_combo_eligible: _1,
      combo_price: _2,
      combo_mrp: _3,
      combo_condition_type: _4,
      combo_condition_category: _5,
      combo_condition_product_ids: _6,
      ...baseUpdate
    } = updateBody;
    result = await client
      .from('products')
      .update(baseUpdate)
      .eq('id', productId)
      .select('*')
      .single();
  }

  if (result.error) throw new Error(result.error.message);

  // If stock quantity was modified during product edit, apply safely via atomic RPC
  if (payload.total_stock !== undefined) {
    return updateProductStockAdmin(productId, { newTotal: payload.total_stock });
  }

  return result.data as Product;
}

export async function updateProductStockAdmin(
  productId: string,
  opts: { delta?: number; newTotal?: number },
): Promise<Product> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_update_stock', {
    p_product_id: productId,
    p_delta: opts.delta ?? null,
    p_new_total: opts.newTotal ?? null,
  });

  if (error) throw new Error(error.message);
  return data as Product;
}

export async function uploadProductImage(file: File): Promise<string> {
  const client = requireSupabase();
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Please upload a JPEG, PNG, WebP, or AVIF image.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image size must be under 5 MB.');
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const fileName = `${Date.now()}-${crypto.randomUUID()}.${ext}`;

  const { error: uploadError } = await client.storage
    .from('product-images')
    .upload(fileName, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type,
    });

  if (uploadError) throw new Error(uploadError.message);

  const { data } = client.storage.from('product-images').getPublicUrl(fileName);
  return toCanonicalStorageUrl(data.publicUrl);
}

// ============================================================================
// ORDERS (CUSTOMER + ADMIN)
// ============================================================================

export interface CartSyncState {
  quantities: Record<string, number>;
  comboOptIns: Record<string, boolean>;
}

export async function fetchCartItems(
  userId: string,
  storeId: StoreId = 'ganga_b',
): Promise<CartSyncState> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('cart_items')
    .select('product_id, quantity, is_combo')
    .eq('user_id', userId)
    .eq('store_id', storeId);

  if (error) {
    if (isMissingComboSchemaError(error.message)) {
      const fallback = await client
        .from('cart_items')
        .select('product_id, quantity')
        .eq('user_id', userId)
        .eq('store_id', storeId);
      if (!fallback.error) {
        const quantities: Record<string, number> = {};
        for (const row of (fallback.data ?? []) as { product_id: string; quantity: number }[]) {
          if (row.quantity > 0) quantities[row.product_id] = row.quantity;
        }
        return { quantities, comboOptIns: {} };
      }
    }
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      if (storeId === 'ganga_b') {
        const legacy = await client
          .from('cart_items')
          .select('product_id, quantity')
          .eq('user_id', userId);
        if (legacy.error) throw new Error(legacy.error.message);
        const quantities: Record<string, number> = {};
        for (const row of (legacy.data ?? []) as { product_id: string; quantity: number }[]) {
          if (row.quantity > 0) quantities[row.product_id] = row.quantity;
        }
        return { quantities, comboOptIns: {} };
      }
      return { quantities: {}, comboOptIns: {} };
    }
    throw new Error(error.message);
  }
  const quantities: Record<string, number> = {};
  const comboOptIns: Record<string, boolean> = {};
  for (const row of (data ?? []) as { product_id: string; quantity: number; is_combo?: boolean }[]) {
    if (row.quantity > 0) {
      quantities[row.product_id] = row.quantity;
      if (row.is_combo) {
        comboOptIns[row.product_id] = true;
      }
    }
  }
  return { quantities, comboOptIns };
}

export async function upsertCartItem(
  productId: string,
  quantity: number,
  storeId: StoreId = 'ganga_b',
  isCombo = false,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('upsert_cart_item', {
    p_product_id: productId,
    p_quantity: quantity,
    p_store_id: storeId,
    p_is_combo: isCombo,
  });
  if (error) {
    if (isMissingComboSchemaError(error.message) || error.message.includes('p_is_combo')) {
      const legacyCombo = await client.rpc('upsert_cart_item', {
        p_product_id: productId,
        p_quantity: quantity,
        p_store_id: storeId,
      });
      if (!legacyCombo.error) return;
    }
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client.rpc('upsert_cart_item', {
        p_product_id: productId,
        p_quantity: quantity,
      });
      if (legacy.error) throw new Error(legacy.error.message);
      return;
    }
    throw new Error(error.message);
  }
}

export async function placeCustomerOrder(
  items: CartItem[],
  storeId: StoreId = 'ganga_b',
): Promise<PlaceOrderResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('place_order', {
    p_items: items,
    p_store_id: storeId,
  });

  if (error) {
    if (storeId === 'ganga_b' && isMissingMultiStoreColumnOrRpc(error.message)) {
      const legacy = await client.rpc('place_order', { p_items: items });
      if (legacy.error) throw new Error(legacy.error.message);
      return legacy.data as PlaceOrderResult;
    }
    throw new Error(error.message);
  }
  return data as PlaceOrderResult;
}

export async function extendOrderDeadlineCustomer(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('extend_order_deadline', {
    p_order_id: orderId,
  });

  if (error) {
    if (error.message.includes('extend_order_deadline')) {
      throw new Error(
        'Database update required: run supabase/migrations/006_extend_collection_deadline.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }
  return data as Order;
}

export async function cancelOrderCustomer(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('customer_cancel_order', {
    p_order_id: orderId,
  });

  if (error) {
    if (error.message.includes('customer_cancel_order')) {
      throw new Error(
        'Database update required: run supabase/migrations/007_customer_cancel_order.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }
  return data as Order;
}

export async function fetchCustomerOrders(
  userId: string,
  storeId: StoreId = 'ganga_b',
): Promise<Order[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('orders')
    .select('*, order_items(*)')
    .eq('user_id', userId)
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      if (storeId === 'ganga_b') {
        const legacy = await client
          .from('orders')
          .select('*, order_items(*)')
          .eq('user_id', userId)
          .order('created_at', { ascending: false });
        if (legacy.error) throw new Error(legacy.error.message);
        return (legacy.data ?? []) as Order[];
      }
      return [];
    }
    throw new Error(error.message);
  }
  return (data ?? []) as Order[];
}

export async function fetchAllOrdersAdmin(storeId: StoreId): Promise<Order[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('orders')
    .select('*, order_items(*)')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message)) {
      if (storeId === 'ganga_b') {
        const legacy = await client
          .from('orders')
          .select('*, order_items(*)')
          .order('created_at', { ascending: false });
        if (legacy.error) throw new Error(legacy.error.message);
        return (legacy.data ?? []) as Order[];
      }
      return [];
    }
    throw new Error(error.message);
  }
  return (data ?? []) as Order[];
}

export async function fetchCustomerQueueInfo(
  storeId: StoreId = 'ganga_b',
): Promise<Record<string, QueuePositionInfo>> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_customer_queue_info', {
    p_store_id: storeId,
  });
  if (error) {
    if (isMissingMultiStoreColumnOrRpc(error.message) || error.message.includes('get_customer_queue_info')) {
      return {};
    }
    throw new Error(error.message);
  }
  return (data ?? {}) as Record<string, QueuePositionInfo>;
}

export async function confirmCollectionAdmin(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_confirm_collection', {
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message);
  return data as Order;
}

export async function cancelOrderAdmin(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_cancel_order', {
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message);
  return data as Order;
}

export async function deleteOrdersAdmin(orderIds: string[]): Promise<number> {
  if (orderIds.length === 0) return 0;
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_delete_orders', {
    p_order_ids: orderIds,
  });
  if (error) {
    if (error.message.includes('admin_delete_orders')) {
      throw new Error(
        'Database update required: run supabase/migrations/002_order_delete_and_revenue_reset.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }
  return Number(data ?? 0);
}

function getRevenueResetStorageKey(storeId: StoreId): string {
  return storeId === 'ganga_b'
    ? 'nightbite_revenue_reset_at'
    : `nightbite_revenue_reset_at_${storeId}`;
}

export async function fetchRevenueResetAtAdmin(storeId: StoreId = 'ganga_b'): Promise<string | null> {
  const client = requireSupabase();
  const storageKey = getRevenueResetStorageKey(storeId);
  const { data, error } = await client.rpc('admin_get_revenue_reset_at');
  if (error) {
    if (error.message.includes('admin_get_revenue_reset_at') || error.message.includes('app_settings')) {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string | null) ?? null;
  try {
    if (resetAt) {
      window.localStorage.setItem(storageKey, resetAt);
    } else {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage errors
  }
  return resetAt;
}

export async function resetRevenueAdmin(storeId: StoreId = 'ganga_b'): Promise<string> {
  const client = requireSupabase();
  const storageKey = getRevenueResetStorageKey(storeId);
  const { data, error } = await client.rpc('admin_reset_revenue');
  if (error) {
    if (error.message.includes('admin_reset_revenue') || error.message.includes('app_settings')) {
      const nowIso = new Date().toISOString();
      try {
        window.localStorage.setItem(storageKey, nowIso);
      } catch {
        // Ignore storage errors
      }
      return nowIso;
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string) || new Date().toISOString();
  try {
    window.localStorage.setItem(storageKey, resetAt);
  } catch {
    // Ignore storage errors
  }
  return resetAt;
}

export async function fetchTotalRevenueAdmin(): Promise<number | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_total_revenue');
  if (error) {
    if (error.message.includes('admin_get_total_revenue') || error.message.includes('app_settings')) {
      return null;
    }
    throw new Error(error.message);
  }
  return data !== null && data !== undefined ? Number(data) : null;
}

function getInvestmentResetStorageKey(storeId: StoreId): string {
  return storeId === 'ganga_b'
    ? 'nightbite_investment_reset_at'
    : `nightbite_investment_reset_at_${storeId}`;
}

export async function fetchInvestmentResetAtAdmin(storeId: StoreId = 'ganga_b'): Promise<string | null> {
  const client = requireSupabase();
  const storageKey = getInvestmentResetStorageKey(storeId);
  const { data, error } = await client.rpc('admin_get_investment_reset_at');
  if (error) {
    if (error.message.includes('admin_get_investment_reset_at') || error.message.includes('app_settings')) {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string | null) ?? null;
  try {
    if (resetAt) {
      window.localStorage.setItem(storageKey, resetAt);
    } else {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage errors
  }
  return resetAt;
}

export async function resetInvestmentAdmin(storeId: StoreId = 'ganga_b'): Promise<string> {
  const client = requireSupabase();
  const storageKey = getInvestmentResetStorageKey(storeId);
  const { data, error } = await client.rpc('admin_reset_investment');
  if (error) {
    if (error.message.includes('admin_reset_investment') || error.message.includes('app_settings')) {
      const nowIso = new Date().toISOString();
      try {
        window.localStorage.setItem(storageKey, nowIso);
      } catch {
        // Ignore storage errors
      }
      return nowIso;
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string) || new Date().toISOString();
  try {
    window.localStorage.setItem(storageKey, resetAt);
  } catch {
    // Ignore storage errors
  }
  return resetAt;
}

export async function fetchTotalInvestmentAdmin(): Promise<number | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_total_investment');
  if (error) {
    if (error.message.includes('admin_get_total_investment') || error.message.includes('app_settings')) {
      return null;
    }
    throw new Error(error.message);
  }
  return data !== null && data !== undefined ? Number(data) : null;
}

// ============================================================================
// CUSTOMERS (ADMIN)
// ============================================================================

export async function fetchCustomersAdmin(): Promise<CustomerSummary[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_customers');
  if (error) throw new Error(error.message);
  return (data ?? []) as CustomerSummary[];
}

export async function toggleBlockCustomerAdmin(
  userId: string,
  isBlocked: boolean,
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_toggle_block_user', {
    p_user_id: userId,
    p_is_blocked: isBlocked,
  });
  if (error) throw new Error(error.message);
}
