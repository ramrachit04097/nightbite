import { getSupabase } from '../lib/supabase';
import type {
  CartItem,
  CustomerSummary,
  Order,
  PlaceOrderResult,
  Product,
  ServerStatus,
  StoreStatus,
} from '../types/database';
import { sortProductsByAvailability, toCanonicalStorageUrl } from '../utils/format';

function requireSupabase() {
  const client = getSupabase();
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return client;
}

// ============================================================================
// AUTHENTICATION
// ============================================================================

export async function signInAsGuest(): Promise<string> {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();

  if (sessionData.session?.user) {
    await ensureCustomerProfile();
    return sessionData.session.user.id;
  }

  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(error?.message ?? 'Failed to start guest session.');
  }

  await ensureCustomerProfile();
  return data.user.id;
}

export async function ensureCustomerProfile(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('ensure_customer_profile');
  if (error) {
    throw new Error(error.message);
  }
}

export async function checkIsAdmin(): Promise<boolean> {
  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session?.user) return false;

  const { data, error } = await client.rpc('is_admin');
  if (error) return false;
  return Boolean(data);
}

export async function signInAdmin(identifier: string, password: string): Promise<void> {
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

  const isAdmin = await checkIsAdmin();
  if (!isAdmin) {
    await client.auth.signOut();
    throw new Error('This account is not authorized as a NightBite administrator.');
  }
}

export async function signOut(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.auth.signOut();
  if (error) throw new Error(error.message);
}

// ============================================================================
// SERVER STATUS & EXPIRATION
// ============================================================================

export async function getServerStatus(): Promise<ServerStatus> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_server_status');
  if (error) throw new Error(error.message);
  return data as ServerStatus;
}

export async function expireOverdueOrders(): Promise<number> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('expire_overdue_orders');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export const DEFAULT_PICKUP_LOCATION = 'Hostel Room';

function parseStoreStatusPayload(
  raw: Record<string, unknown> | null | undefined,
  updatedAt?: string,
): StoreStatus {
  const loc = typeof raw?.pickup_location === 'string' ? raw.pickup_location.trim() : '';
  const rawReopenAt =
    typeof raw?.reopen_at === 'string' && raw.reopen_at.trim() ? raw.reopen_at.trim() : null;
  const validReopenAt =
    rawReopenAt && !Number.isNaN(new Date(rawReopenAt).getTime()) ? rawReopenAt : null;

  return {
    is_open: typeof raw?.is_open === 'boolean' ? raw.is_open : true,
    closed_message: typeof raw?.closed_message === 'string' ? raw.closed_message : '',
    pickup_location: loc || DEFAULT_PICKUP_LOCATION,
    reopen_at: validReopenAt,
    updated_at: updatedAt,
  };
}

export async function fetchStoreStatus(): Promise<StoreStatus> {
  const client = requireSupabase();
  const { data: rowData, error: rowError } = await client
    .from('app_settings')
    .select('value, updated_at')
    .eq('key', 'store_status')
    .maybeSingle();

  if (!rowError && rowData) {
    return parseStoreStatusPayload(
      rowData.value as Record<string, unknown> | null,
      rowData.updated_at as string | undefined,
    );
  }

  const { data, error } = await client.rpc('get_store_status');
  if (error) {
    if (error.message.includes('get_store_status') || error.message.includes('app_settings')) {
      return {
        is_open: true,
        closed_message: '',
        pickup_location: DEFAULT_PICKUP_LOCATION,
        reopen_at: null,
      };
    }
    throw new Error(error.message);
  }
  return parseStoreStatusPayload(data as Record<string, unknown> | null);
}

export async function setStoreStatusAdmin(
  isOpen: boolean,
  closedMessage = '',
  reopenAt: string | null = null,
): Promise<StoreStatus> {
  const client = requireSupabase();
  const current = await fetchStoreStatus().catch(() => ({
    is_open: true,
    closed_message: '',
    pickup_location: DEFAULT_PICKUP_LOCATION,
    reopen_at: null,
  }));

  const nowIso = new Date().toISOString();
  const payload = {
    is_open: isOpen,
    closed_message: isOpen ? '' : closedMessage.trim(),
    pickup_location: current.pickup_location || DEFAULT_PICKUP_LOCATION,
    reopen_at: isOpen ? null : reopenAt,
  };

  const { data, error } = await client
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

  if (error) {
    if (error.message.includes('app_settings')) {
      throw new Error(
        'Database update required: run supabase/migrations/003_store_status.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }

  return parseStoreStatusPayload(
    data?.value as Record<string, unknown> | null,
    data?.updated_at as string | undefined,
  );
}

export async function setPickupLocationAdmin(pickupLocation: string): Promise<StoreStatus> {
  const trimmed = pickupLocation.trim();
  if (!trimmed) {
    throw new Error('Enter a valid pickup location.');
  }

  const client = requireSupabase();
  const current = await fetchStoreStatus().catch(() => ({
    is_open: true,
    closed_message: '',
    pickup_location: DEFAULT_PICKUP_LOCATION,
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
        key: 'store_status',
        value: payload,
        updated_at: nowIso,
      },
      { onConflict: 'key' },
    )
    .select('value, updated_at')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return parseStoreStatusPayload(
    data?.value as Record<string, unknown> | null,
    data?.updated_at as string | undefined,
  );
}

// ============================================================================
// PRODUCTS (CUSTOMER + ADMIN)
// ============================================================================

export async function fetchActiveProducts(): Promise<Product[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('products')
    .select('*')
    .eq('is_active', true)
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
  return sortProductsByAvailability((data ?? []) as Product[]);
}

export async function fetchAllProductsAdmin(): Promise<Product[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('products')
    .select('*')
    .order('is_active', { ascending: false })
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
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
}

export async function createProductAdmin(payload: ProductUpsertPayload): Promise<Product> {
  const client = requireSupabase();
  const { data, error } = await client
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
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message);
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

  const { data, error } = await client
    .from('products')
    .update(updateBody)
    .eq('id', productId)
    .select('*')
    .single();

  if (error) throw new Error(error.message);

  // If stock quantity was modified during product edit, apply safely via atomic RPC
  if (payload.total_stock !== undefined) {
    return updateProductStockAdmin(productId, { newTotal: payload.total_stock });
  }

  return data as Product;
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

export async function fetchCartItems(userId: string): Promise<Record<string, number>> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('cart_items')
    .select('product_id, quantity')
    .eq('user_id', userId);

  if (error) throw new Error(error.message);
  const map: Record<string, number> = {};
  for (const row of (data ?? []) as { product_id: string; quantity: number }[]) {
    if (row.quantity > 0) {
      map[row.product_id] = row.quantity;
    }
  }
  return map;
}

export async function upsertCartItem(productId: string, quantity: number): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('upsert_cart_item', {
    p_product_id: productId,
    p_quantity: quantity,
  });
  if (error) throw new Error(error.message);
}

export async function placeCustomerOrder(items: CartItem[]): Promise<PlaceOrderResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('place_order', {
    p_items: items,
  });

  if (error) throw new Error(error.message);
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

export async function fetchCustomerOrders(userId: string): Promise<Order[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('orders')
    .select('*, order_items(*)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Order[];
}

export async function fetchAllOrdersAdmin(): Promise<Order[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('orders')
    .select('*, order_items(*)')
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Order[];
}

export async function acceptOrderAdmin(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_accept_order', {
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message);
  return data as Order;
}

export async function rejectOrderAdmin(orderId: string): Promise<Order> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_reject_order', {
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message);
  return data as Order;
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

const REVENUE_RESET_STORAGE_KEY = 'nightbite_revenue_reset_at';

export async function fetchRevenueResetAtAdmin(): Promise<string | null> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_revenue_reset_at');
  if (error) {
    if (error.message.includes('admin_get_revenue_reset_at') || error.message.includes('app_settings')) {
      try {
        return window.localStorage.getItem(REVENUE_RESET_STORAGE_KEY);
      } catch {
        return null;
      }
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string | null) ?? null;
  try {
    if (resetAt) {
      window.localStorage.setItem(REVENUE_RESET_STORAGE_KEY, resetAt);
    } else {
      window.localStorage.removeItem(REVENUE_RESET_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return resetAt;
}

export async function resetRevenueAdmin(): Promise<string> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_reset_revenue');
  if (error) {
    if (error.message.includes('admin_reset_revenue') || error.message.includes('app_settings')) {
      const nowIso = new Date().toISOString();
      try {
        window.localStorage.setItem(REVENUE_RESET_STORAGE_KEY, nowIso);
      } catch {
        // Ignore storage errors
      }
      return nowIso;
    }
    throw new Error(error.message);
  }
  const resetAt = (data as string) || new Date().toISOString();
  try {
    window.localStorage.setItem(REVENUE_RESET_STORAGE_KEY, resetAt);
  } catch {
    // Ignore storage errors
  }
  return resetAt;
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
