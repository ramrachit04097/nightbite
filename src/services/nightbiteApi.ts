import { getSupabase } from '../lib/supabase';
import {
  getStoreConfig,
  isStoreId,
  type BulkPriceAdjustmentResult,
  type CartItem,
  type ComboConditionType,
  type CustomerSummary,
  type Order,
  type PlaceOrderResult,
  type PriceAdjustmentLog,
  type Product,
  type ProductSuggestion,
  type QueuePositionInfo,
  type ServerStatus,
  type StoreId,
  type StoreStatus,
  type SuggestionStatus,
} from '../types/database';
import {
  sanitizeSuggestionInput,
  sortProductsByAvailability,
  toCanonicalStorageUrl,
} from '../utils/format';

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

function parseAlertMessagesArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

interface StoreVacationRow {
  vacation_mode_enabled?: boolean | null;
  vacation_message?: string | null;
  expected_return_date?: string | null;
  updated_at?: string | null;
}

function isMissingVacationOrSuggestionSchema(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('store_settings') ||
    lower.includes('product_suggestions') ||
    lower.includes('admin_set_vacation_mode') ||
    lower.includes('submit_product_suggestion') ||
    lower.includes('admin_get_suggestions') ||
    lower.includes('admin_update_suggestion_status') ||
    lower.includes('pgrst202') ||
    lower.includes('pgrst205') ||
    lower.includes('could not find the function') ||
    lower.includes('schema cache') ||
    lower.includes('does not exist')
  );
}

function parseStoreStatusPayload(
  storeId: StoreId,
  raw: Record<string, unknown> | null | undefined,
  updatedAt?: string,
  vacationRow?: StoreVacationRow | null,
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
  const alertMessages = parseAlertMessagesArray(raw?.alert_messages);
  const legacyAlert = typeof raw?.alert_message === 'string' ? raw.alert_message : '';

  const vacEnabled =
    vacationRow !== undefined && vacationRow !== null
      ? Boolean(vacationRow.vacation_mode_enabled)
      : Boolean(raw?.vacation_mode_enabled);

  const vacMsg =
    vacationRow !== undefined && vacationRow !== null
      ? (vacationRow.vacation_message ?? '')
      : typeof raw?.vacation_message === 'string'
        ? raw.vacation_message
        : '';

  const rawReturnDate =
    vacationRow !== undefined && vacationRow !== null
      ? vacationRow.expected_return_date ?? null
      : typeof raw?.expected_return_date === 'string' && raw.expected_return_date.trim()
        ? raw.expected_return_date.trim()
        : null;
  const validReturnDate =
    rawReturnDate && !Number.isNaN(new Date(rawReturnDate).getTime()) ? rawReturnDate : null;

  return {
    store_id: storeId,
    is_open: typeof raw?.is_open === 'boolean' ? raw.is_open : true,
    closed_message: typeof raw?.closed_message === 'string' ? raw.closed_message : '',
    pickup_location: loc || getDefaultPickupLocation(storeId),
    reopen_at: validReopenAt,
    close_at: validCloseAt,
    alert_message: alertMessages ? (alertMessages[0] ?? '') : legacyAlert,
    alert_messages: alertMessages,
    vacation_mode_enabled: vacEnabled,
    vacation_message: vacMsg,
    expected_return_date: validReturnDate,
    updated_at: updatedAt ?? vacationRow?.updated_at ?? undefined,
  };
}

export async function fetchStoreStatus(storeId: StoreId = 'ganga_b'): Promise<StoreStatus> {
  const client = requireSupabase();
  const [appRes, vacRes] = await Promise.all([
    client
      .from('app_settings')
      .select('value, updated_at')
      .eq('store_id', storeId)
      .eq('key', 'store_status')
      .maybeSingle(),
    client
      .from('store_settings')
      .select('vacation_mode_enabled, vacation_message, expected_return_date, updated_at')
      .eq('store_id', storeId)
      .maybeSingle(),
  ]);

  const vacRow = !vacRes.error ? ((vacRes.data as StoreVacationRow | null) ?? null) : null;

  if (!appRes.error && appRes.data) {
    return parseStoreStatusPayload(
      storeId,
      appRes.data.value as Record<string, unknown> | null,
      appRes.data.updated_at as string | undefined,
      vacRow,
    );
  }

  if (appRes.error && isMissingMultiStoreColumnOrRpc(appRes.error.message)) {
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
          vacRow,
        );
      }
    }
    return parseStoreStatusPayload(storeId, null, undefined, vacRow);
  }

  const { data, error } = await client.rpc('get_store_status', { p_store_id: storeId });
  if (error) {
    if (
      error.message.includes('get_store_status') ||
      error.message.includes('app_settings') ||
      isMissingMultiStoreColumnOrRpc(error.message)
    ) {
      return parseStoreStatusPayload(storeId, null, undefined, vacRow);
    }
    throw new Error(error.message);
  }
  return parseStoreStatusPayload(storeId, data as Record<string, unknown> | null, undefined, vacRow);
}

export async function setStoreStatusAdmin(
  storeId: StoreId,
  isOpen: boolean,
  closedMessage = '',
  reopenAt: string | null = null,
  closeAt: string | null = null,
): Promise<StoreStatus> {
  const client = requireSupabase();
  const current: StoreStatus = await fetchStoreStatus(storeId).catch(
    (): StoreStatus => ({
      store_id: storeId,
      is_open: true,
      closed_message: '',
      pickup_location: getDefaultPickupLocation(storeId),
      reopen_at: null,
      close_at: null,
      alert_message: '',
      alert_messages: undefined,
      vacation_mode_enabled: false,
      vacation_message: '',
      expected_return_date: null,
    }),
  );

  const preservedAlert = (current.alert_message ?? '').trim();
  const preservedAlertMessages = current.alert_messages;

  const hasSchedule = !isOpen || Boolean(closeAt);
  const nextClosedMsg = hasSchedule ? closedMessage.trim() : '';
  const nextReopenAt = hasSchedule ? reopenAt : null;
  const nextCloseAt = isOpen ? closeAt : null;

  const { data, error } = await client.rpc('admin_set_store_status', {
    p_is_open: isOpen,
    p_closed_message: nextClosedMsg,
    p_pickup_location: current.pickup_location,
    p_reopen_at: nextReopenAt,
    p_close_at: nextCloseAt,
  });

  if (error) {
    const nowIso = new Date().toISOString();
    const payload: Record<string, unknown> = {
      is_open: isOpen,
      closed_message: nextClosedMsg,
      pickup_location: current.pickup_location || getDefaultPickupLocation(storeId),
      reopen_at: nextReopenAt,
      close_at: nextCloseAt,
      alert_message: preservedAlert,
      vacation_mode_enabled: Boolean(current.vacation_mode_enabled),
      vacation_message: current.vacation_message ?? '',
      expected_return_date: current.expected_return_date ?? null,
    };
    if (preservedAlertMessages !== undefined) {
      payload.alert_messages = preservedAlertMessages;
    }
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

  const parsed = parseStoreStatusPayload(storeId, data as Record<string, unknown> | null);

  // Preserve alert_messages / alert_message if server RPC predates migration 018
  const needsAlertMerge =
    (preservedAlertMessages !== undefined && parsed.alert_messages === undefined) ||
    (Boolean(preservedAlert) && !parsed.alert_message);

  if (needsAlertMerge) {
    const nowIso = new Date().toISOString();
    const mergedPayload: Record<string, unknown> = {
      is_open: parsed.is_open,
      closed_message: parsed.closed_message,
      pickup_location: parsed.pickup_location,
      reopen_at: parsed.reopen_at,
      close_at: parsed.close_at ?? null,
      alert_message: preservedAlert,
      vacation_mode_enabled: Boolean(current.vacation_mode_enabled),
      vacation_message: current.vacation_message ?? '',
      expected_return_date: current.expected_return_date ?? null,
    };
    if (preservedAlertMessages !== undefined) {
      mergedPayload.alert_messages = preservedAlertMessages;
    }
    const { data: mergedData } = await client
      .from('app_settings')
      .upsert(
        {
          store_id: storeId,
          key: 'store_status',
          value: mergedPayload,
          updated_at: nowIso,
        },
        { onConflict: 'store_id,key' },
      )
      .select('value, updated_at')
      .single();
    if (mergedData) {
      return parseStoreStatusPayload(
        storeId,
        mergedData.value as Record<string, unknown> | null,
        mergedData.updated_at as string | undefined,
      );
    }
    return {
      ...parsed,
      alert_message: preservedAlert,
      alert_messages: preservedAlertMessages,
    };
  }

  return parsed;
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
  const current: StoreStatus = await fetchStoreStatus(storeId).catch(
    (): StoreStatus => ({
      store_id: storeId,
      is_open: true,
      closed_message: '',
      pickup_location: getDefaultPickupLocation(storeId),
      reopen_at: null,
      close_at: null,
      alert_message: '',
      alert_messages: undefined,
      vacation_mode_enabled: false,
      vacation_message: '',
      expected_return_date: null,
    }),
  );

  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    is_open: current.is_open,
    closed_message: current.closed_message,
    pickup_location: trimmed,
    reopen_at: !current.is_open || current.close_at ? current.reopen_at : null,
    close_at: current.is_open ? current.close_at ?? null : null,
    alert_message: current.alert_message ?? '',
    vacation_mode_enabled: Boolean(current.vacation_mode_enabled),
    vacation_message: current.vacation_message ?? '',
    expected_return_date: current.expected_return_date ?? null,
  };
  if (current.alert_messages !== undefined) {
    payload.alert_messages = current.alert_messages;
  }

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

export async function setAlertMessagesAdmin(
  storeId: StoreId,
  alertMessages: string[],
): Promise<StoreStatus> {
  const cleaned = alertMessages.map((m) => m.trim()).filter(Boolean);
  const firstMessage = cleaned[0] ?? '';
  const client = requireSupabase();

  const { data: rpcData, error: rpcError } = await client.rpc('admin_set_alert_messages', {
    p_alert_messages: cleaned,
  });

  if (!rpcError && rpcData) {
    return parseStoreStatusPayload(storeId, rpcData as Record<string, unknown> | null);
  }

  const current: StoreStatus = await fetchStoreStatus(storeId).catch(
    (): StoreStatus => ({
      store_id: storeId,
      is_open: true,
      closed_message: '',
      pickup_location: getDefaultPickupLocation(storeId),
      reopen_at: null,
      close_at: null,
      alert_message: '',
      alert_messages: undefined,
      vacation_mode_enabled: false,
      vacation_message: '',
      expected_return_date: null,
    }),
  );

  const nowIso = new Date().toISOString();
  const payload = {
    is_open: current.is_open,
    closed_message: current.closed_message,
    pickup_location: current.pickup_location || getDefaultPickupLocation(storeId),
    reopen_at: !current.is_open || current.close_at ? current.reopen_at : null,
    close_at: current.is_open ? current.close_at ?? null : null,
    alert_message: firstMessage,
    alert_messages: cleaned,
    vacation_mode_enabled: Boolean(current.vacation_mode_enabled),
    vacation_message: current.vacation_message ?? '',
    expected_return_date: current.expected_return_date ?? null,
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

export async function setVacationModeAdmin(
  storeId: StoreId,
  enabled: boolean,
  vacationMessage = '',
  expectedReturnDate: string | null = null,
): Promise<StoreStatus> {
  const client = requireSupabase();
  const cleanMessage = sanitizeSuggestionInput(vacationMessage, 300);
  const cleanReturnDate =
    expectedReturnDate && !Number.isNaN(new Date(expectedReturnDate).getTime())
      ? new Date(expectedReturnDate).toISOString()
      : null;

  const { data, error } = await client.rpc('admin_set_vacation_mode', {
    p_enabled: enabled,
    p_message: cleanMessage,
    p_expected_return_date: cleanReturnDate,
  });

  if (!error && data) {
    return parseStoreStatusPayload(storeId, data as Record<string, unknown> | null);
  }

  if (error && !isMissingVacationOrSuggestionSchema(error.message)) {
    throw new Error(error.message);
  }

  // Graceful fallback if 023_vacation_mode_and_suggestions.sql has not been applied yet:
  // mirror into app_settings and store_settings (if present)
  const adminStore = await getAdminStore();
  if (!adminStore || adminStore !== storeId) {
    throw new Error('UNAUTHORIZED: Admin privileges required.');
  }

  const current = await fetchStoreStatus(storeId).catch(() => ({
    store_id: storeId,
    is_open: true,
    closed_message: '',
    pickup_location: getDefaultPickupLocation(storeId),
    reopen_at: null,
    close_at: null,
    alert_message: '',
    alert_messages: undefined,
  }));

  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    is_open: current.is_open,
    closed_message: current.closed_message,
    pickup_location: current.pickup_location || getDefaultPickupLocation(storeId),
    reopen_at: current.reopen_at ?? null,
    close_at: current.close_at ?? null,
    alert_message: current.alert_message ?? '',
    vacation_mode_enabled: enabled,
    vacation_message: cleanMessage,
    expected_return_date: cleanReturnDate,
  };
  if (current.alert_messages !== undefined) {
    payload.alert_messages = current.alert_messages;
  }

  await client
    .from('store_settings')
    .upsert(
      {
        store_id: storeId,
        vacation_mode_enabled: enabled,
        vacation_message: cleanMessage,
        expected_return_date: cleanReturnDate,
        updated_at: nowIso,
      },
      { onConflict: 'store_id' },
    )
    .then(() => undefined, () => undefined);

  const { data: appData, error: appError } = await client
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

  if (appError) {
    throw new Error(appError.message);
  }

  return parseStoreStatusPayload(
    storeId,
    appData?.value as Record<string, unknown> | null,
    appData?.updated_at as string | undefined,
    {
      vacation_mode_enabled: enabled,
      vacation_message: cleanMessage,
      expected_return_date: cleanReturnDate,
      updated_at: nowIso,
    },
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

const processedBulkPriceBatches = new Map<string, BulkPriceAdjustmentResult>();

function getPriceAdjustmentStorageKey(storeId: StoreId): string {
  return `nightbite_price_adjustment_logs_${storeId}`;
}

function isMissingBulkPriceRpcOrTable(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('admin_bulk_adjust_product_prices') ||
    lower.includes('price_adjustment_logs') ||
    lower.includes('pgrst202') ||
    lower.includes('pgrst205') ||
    lower.includes('does not exist') ||
    lower.includes('could not find the function')
  );
}

export async function bulkAdjustProductPricesAdmin(
  storeId: StoreId,
  productIds: string[],
  amount: number,
  idempotencyKey?: string,
): Promise<BulkPriceAdjustmentResult> {
  const client = requireSupabase();

  const uniqueIds = Array.from(new Set(productIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one product to adjust prices.');
  }

  const cleanAmount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(cleanAmount) || cleanAmount === 0 || Math.abs(cleanAmount) > 10000) {
    throw new Error('Enter a valid non-zero adjustment amount within ±₹10,000.');
  }

  const batchId = idempotencyKey?.trim() || crypto.randomUUID();
  const cachedBatch = processedBulkPriceBatches.get(batchId);
  if (cachedBatch) {
    return cachedBatch;
  }

  const { data, error } = await client.rpc('admin_bulk_adjust_product_prices', {
    p_product_ids: uniqueIds,
    p_amount: cleanAmount,
    p_idempotency_key: batchId,
  });

  if (!error && data) {
    const result = data as BulkPriceAdjustmentResult;
    processedBulkPriceBatches.set(batchId, result);
    return result;
  }

  if (error && !isMissingBulkPriceRpcOrTable(error.message)) {
    throw new Error(error.message);
  }

  // Fallback path if 019_bulk_price_adjustment.sql has not been executed yet:
  // Server-side admin RLS still enforces store_id = public.admin_store_id().
  const adminStore = await getAdminStore();
  if (!adminStore || adminStore !== storeId) {
    throw new Error('UNAUTHORIZED: Admin privileges required.');
  }

  const { data: currentRows, error: fetchError } = await client
    .from('products')
    .select('id, name, selling_price')
    .eq('store_id', storeId)
    .in('id', uniqueIds);

  if (fetchError) throw new Error(fetchError.message);

  const rows = (currentRows ?? []) as { id: string; name: string; selling_price: number }[];
  if (rows.length !== uniqueIds.length) {
    throw new Error('One or more selected products could not be verified in your store.');
  }

  const sortedRows = [...rows].sort((a, b) => a.name.localeCompare(b.name));
  for (const row of sortedRows) {
    const previousPrice = Math.round(Number(row.selling_price) * 100) / 100;
    const newPrice = Math.round((previousPrice + cleanAmount) * 100) / 100;
    if (newPrice < 0) {
      throw new Error(
        `Cannot decrease "${row.name}" by ₹${Math.abs(cleanAmount)}: price cannot go below ₹0.`,
      );
    }
  }

  const nowIso = new Date().toISOString();
  const items: BulkPriceAdjustmentResult['items'] = [];

  for (const row of sortedRows) {
    const previousPrice = Math.round(Number(row.selling_price) * 100) / 100;
    const newPrice = Math.round((previousPrice + cleanAmount) * 100) / 100;

    const { data: updatedRow, error: updateError } = await client
      .from('products')
      .update({ selling_price: newPrice })
      .eq('id', row.id)
      .eq('store_id', storeId)
      .eq('selling_price', row.selling_price)
      .select('id')
      .maybeSingle();

    if (updateError) throw new Error(updateError.message);
    if (!updatedRow) {
      throw new Error(`Price for "${row.name}" changed concurrently. Please refresh and try again.`);
    }

    items.push({
      product_id: row.id,
      product_name: row.name,
      previous_price: previousPrice,
      new_price: newPrice,
      adjustment_amount: cleanAmount,
    });
  }

  const result: BulkPriceAdjustmentResult = {
    updated_count: items.length,
    adjustment_batch_id: batchId,
    adjustment_amount: cleanAmount,
    created_at: nowIso,
    items,
  };

  processedBulkPriceBatches.set(batchId, result);

  try {
    const storageKey = getPriceAdjustmentStorageKey(storeId);
    const existingRaw = window.localStorage.getItem(storageKey);
    const existing: PriceAdjustmentLog[] = existingRaw ? JSON.parse(existingRaw) : [];
    const newLogs: PriceAdjustmentLog[] = items.map((item) => ({
      id: crypto.randomUUID(),
      store_id: storeId,
      adjustment_batch_id: batchId,
      product_id: item.product_id,
      product_name_snapshot: item.product_name,
      previous_price: item.previous_price,
      new_price: item.new_price,
      adjustment_amount: item.adjustment_amount,
      created_at: nowIso,
    }));
    window.localStorage.setItem(storageKey, JSON.stringify([...newLogs, ...existing].slice(0, 50)));
  } catch {
    // Ignore localStorage quota/privacy issues
  }

  return result;
}

export async function fetchPriceAdjustmentLogsAdmin(
  storeId: StoreId,
): Promise<PriceAdjustmentLog[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('price_adjustment_logs')
    .select('*')
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) {
    if (isMissingBulkPriceRpcOrTable(error.message)) {
      try {
        const raw = window.localStorage.getItem(getPriceAdjustmentStorageKey(storeId));
        return raw ? (JSON.parse(raw) as PriceAdjustmentLog[]) : [];
      } catch {
        return [];
      }
    }
    throw new Error(error.message);
  }

  return (data ?? []) as PriceAdjustmentLog[];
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

export async function resetOrderNumbersAdmin(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('admin_reset_order_numbers');
  if (error) {
    if (
      error.message.includes('admin_reset_order_numbers') ||
      error.message.includes('schema cache')
    ) {
      throw new Error(
        'Database update required: run supabase/migrations/020_order_number_reset.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }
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

// ============================================================================
// PRODUCT SUGGESTIONS (CUSTOMER + ADMIN)
// ============================================================================

export interface SubmitSuggestionPayload {
  productName: string;
  category?: string | null;
  additionalDetails?: string | null;
}

export async function submitProductSuggestion(
  storeId: StoreId,
  payload: SubmitSuggestionPayload,
): Promise<ProductSuggestion> {
  const client = requireSupabase();
  const cleanName = sanitizeSuggestionInput(payload.productName, 100).replace(/\s+/g, ' ');
  if (!cleanName) {
    throw new Error('Please enter the product name you want NightBite to stock.');
  }

  const cleanCategory = payload.category ? sanitizeSuggestionInput(payload.category, 40) : null;
  const cleanDetails = payload.additionalDetails
    ? sanitizeSuggestionInput(payload.additionalDetails, 300)
    : null;

  const { data, error } = await client.rpc('submit_product_suggestion', {
    p_store_id: storeId,
    p_product_name: cleanName,
    p_category: cleanCategory || null,
    p_additional_details: cleanDetails || null,
  });

  if (error) {
    if (isMissingVacationOrSuggestionSchema(error.message)) {
      throw new Error(
        'Suggestions database setup is pending: please ask admin to run supabase/migrations/023_vacation_mode_and_suggestions.sql in Supabase SQL Editor.',
      );
    }
    throw new Error(error.message);
  }

  return data as ProductSuggestion;
}

export async function fetchMySuggestionsCustomer(
  userId: string,
  storeId: StoreId,
): Promise<ProductSuggestion[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('product_suggestions')
    .select('*')
    .eq('user_id', userId)
    .eq('store_id', storeId)
    .order('created_at', { ascending: false })
    .limit(15);

  if (error) {
    if (isMissingVacationOrSuggestionSchema(error.message)) {
      return [];
    }
    throw new Error(error.message);
  }

  return (data ?? []) as ProductSuggestion[];
}

export async function fetchSuggestionsAdmin(
  storeId: StoreId,
): Promise<{ suggestions: ProductSuggestion[]; migrationMissing: boolean }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_get_suggestions');

  if (!error) {
    return {
      suggestions: (data ?? []) as ProductSuggestion[],
      migrationMissing: false,
    };
  }

  if (isMissingVacationOrSuggestionSchema(error.message)) {
    const direct = await client
      .from('product_suggestions')
      .select('*')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false });

    if (!direct.error) {
      return {
        suggestions: (direct.data ?? []) as ProductSuggestion[],
        migrationMissing: false,
      };
    }

    if (isMissingVacationOrSuggestionSchema(direct.error.message)) {
      return { suggestions: [], migrationMissing: true };
    }
    throw new Error(direct.error.message);
  }

  throw new Error(error.message);
}

export async function updateSuggestionStatusAdmin(
  storeId: StoreId,
  suggestionId: string,
  status: SuggestionStatus,
): Promise<ProductSuggestion> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_update_suggestion_status', {
    p_suggestion_id: suggestionId,
    p_status: status,
  });

  if (!error && data) {
    return data as ProductSuggestion;
  }

  if (error && !isMissingVacationOrSuggestionSchema(error.message)) {
    throw new Error(error.message);
  }

  const direct = await client
    .from('product_suggestions')
    .update({
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('id', suggestionId)
    .eq('store_id', storeId)
    .select('*')
    .single();

  if (direct.error) {
    if (isMissingVacationOrSuggestionSchema(direct.error.message)) {
      throw new Error(
        'Database update required: run supabase/migrations/023_vacation_mode_and_suggestions.sql in your Supabase SQL Editor.',
      );
    }
    throw new Error(direct.error.message);
  }

  return direct.data as ProductSuggestion;
}

