export type StoreId = 'ganga_b' | 'vedavati';

export interface StoreConfig {
  id: StoreId;
  name: string;
  subtitle: string;
  defaultPickupLocation: string;
}

export const STORES: StoreConfig[] = [
  {
    id: 'ganga_b',
    name: 'Ganga B',
    subtitle: 'Ganga B Hostel Store',
    defaultPickupLocation: 'Hostel Room',
  },
  {
    id: 'vedavati',
    name: 'Vedavati',
    subtitle: 'Vedavati Hostel Store',
    defaultPickupLocation: 'Vedavati Hostel Room',
  },
];

export function isStoreId(val: unknown): val is StoreId {
  return val === 'ganga_b' || val === 'vedavati';
}

export function getStoreConfig(storeId: StoreId): StoreConfig {
  return STORES.find((s) => s.id === storeId) ?? STORES[0];
}

export enum OrderStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export type ComboConditionType = 'any' | 'category' | 'product';

export interface Product {
  id: string;
  store_id?: StoreId;
  name: string;
  description: string;
  pack_size: string;
  image_url: string | null;
  original_price: number;
  selling_price: number;
  total_stock: number;
  reserved_stock: number;
  category_id: string | null;
  is_active: boolean;
  is_combo_eligible?: boolean;
  combo_price?: number | null;
  combo_mrp?: number | null;
  combo_condition_type?: ComboConditionType;
  combo_condition_category?: string | null;
  combo_condition_product_ids?: string[] | null;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string;
  product_name_snapshot: string;
  product_image_snapshot: string | null;
  pack_size_snapshot: string;
  unit_price_snapshot: number;
  unit_original_price_snapshot?: number;
  unit_mrp_snapshot?: number | null;
  is_combo_applied?: boolean;
  quantity: number;
  subtotal: number;
}

export interface Order {
  id: string;
  store_id?: StoreId;
  order_number: string;
  user_id: string;
  total_amount: number;
  status: OrderStatus;
  created_at: string;
  accepted_at: string | null;
  collection_deadline: string | null;
  collected_at: string | null;
  cancelled_at: string | null;
  expired_at: string | null;
  deadline_extended?: boolean;
  rejection_reason?: string | null;
  order_items?: OrderItem[];
}

export interface CustomerSummary {
  id: string;
  created_at: string;
  is_blocked: boolean;
  total_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  expired_orders: number;
  guest_number?: number | null;
  guest_name?: string | null;
}

export interface ServerStatus {
  server_now: string;
  ist_date: string;
  is_blocked: boolean;
  has_active_order?: boolean;
  active_order_id?: string | null;
  has_ordered_today: boolean;
  today_order_id: string | null;
}

export const DEFAULT_ANIMATED_MESSAGES: string[] = [
  'Items may be restocked if an order is cancelled. Keep checking!',
  'Prices & stock availability are subject to change.',
];

export interface AnimatedMessageTheme {
  id: string;
  containerClass: string;
  textClass: string;
  iconWrapClass: string;
  barActiveClass: string;
  barInactiveClass: string;
}

export const ANIMATED_MESSAGE_THEMES: AnimatedMessageTheme[] = [
  {
    id: 'emerald-mint',
    containerClass:
      'border-emerald-300 bg-gradient-to-r from-emerald-100/80 via-teal-50/80 to-white text-emerald-950 shadow-xs',
    textClass: 'font-display font-semibold tracking-[-0.01em]',
    iconWrapClass: 'bg-emerald-600/15 text-[#0F5132]',
    barActiveClass: 'bg-[#0F5132]',
    barInactiveClass: 'bg-emerald-300/80',
  },
  {
    id: 'amber-gold',
    containerClass:
      'border-amber-300 bg-gradient-to-r from-amber-100/90 via-yellow-50/80 to-orange-50/50 text-amber-950 shadow-xs',
    textClass: 'font-display font-semibold tracking-[-0.01em]',
    iconWrapClass: 'bg-amber-500/20 text-amber-800',
    barActiveClass: 'bg-amber-600',
    barInactiveClass: 'bg-amber-300/80',
  },
  {
    id: 'sky-cyan',
    containerClass:
      'border-sky-300 bg-gradient-to-r from-sky-100/80 via-cyan-50/75 to-white text-sky-950 shadow-xs',
    textClass: 'font-semibold',
    iconWrapClass: 'bg-sky-600/15 text-sky-700',
    barActiveClass: 'bg-sky-600',
    barInactiveClass: 'bg-sky-200',
  },
  {
    id: 'royal-violet',
    containerClass:
      'border-violet-300 bg-gradient-to-r from-violet-100/80 via-purple-50/70 to-fuchsia-50/40 text-violet-950 shadow-xs',
    textClass: 'font-display font-semibold tracking-[-0.01em]',
    iconWrapClass: 'bg-violet-600/15 text-violet-700',
    barActiveClass: 'bg-violet-600',
    barInactiveClass: 'bg-violet-200',
  },
  {
    id: 'sunset-orange',
    containerClass:
      'border-orange-300 bg-gradient-to-r from-orange-100/85 via-amber-50/70 to-rose-50/40 text-orange-950 shadow-xs',
    textClass: 'font-semibold',
    iconWrapClass: 'bg-orange-600/15 text-orange-700',
    barActiveClass: 'bg-orange-600',
    barInactiveClass: 'bg-orange-200',
  },
  {
    id: 'berry-rose',
    containerClass:
      'border-rose-300 bg-gradient-to-r from-rose-100/80 via-pink-50/70 to-white text-rose-950 shadow-xs',
    textClass: 'font-semibold',
    iconWrapClass: 'bg-rose-600/15 text-rose-700',
    barActiveClass: 'bg-rose-600',
    barInactiveClass: 'bg-rose-200',
  },
];

export function getAnimatedMessageTheme(index: number): AnimatedMessageTheme {
  const safeIndex = Math.abs(index) % ANIMATED_MESSAGE_THEMES.length;
  return ANIMATED_MESSAGE_THEMES[safeIndex];
}

export interface StoreStatus {
  store_id?: StoreId;
  is_open: boolean;
  closed_message: string;
  pickup_location: string;
  reopen_at: string | null;
  close_at?: string | null;
  alert_message?: string;
  alert_messages?: string[];
  vacation_mode_enabled?: boolean;
  vacation_message?: string;
  expected_return_date?: string | null;
  updated_at?: string;
}

export type SuggestionStatus =
  | 'NEW'
  | 'REVIEWED'
  | 'APPROVED'
  | 'REJECTED'
  | 'ADDED_TO_INVENTORY';

export const SUGGESTION_CATEGORIES = [
  'Chips',
  'Biscuits',
  'Chocolates',
  'Cold Drinks',
  'Instant Noodles',
  'Other',
] as const;

export type SuggestionCategory = (typeof SUGGESTION_CATEGORIES)[number];

export interface ProductSuggestion {
  id: string;
  store_id: StoreId;
  user_id: string;
  customer_label?: string | null;
  product_name: string;
  normalized_name: string;
  category: SuggestionCategory | string | null;
  additional_details: string | null;
  status: SuggestionStatus;
  created_at: string;
  updated_at: string;
  reviewed_by?: string | null;
}

export interface GroupedSuggestionDemand {
  normalized_name: string;
  display_name: string;
  request_count: number;
  latest_created_at: string;
  categories: string[];
  statuses: Record<SuggestionStatus, number>;
}

export interface CartItem {
  product_id: string;
  quantity: number;
  is_combo?: boolean;
}

export interface PlaceOrderResult {
  order_id: string;
  order_number: string;
  total_amount: number;
  status: OrderStatus;
  created_at: string;
  queue_position?: number | null;
}

export interface QueuePositionInfo {
  position: number;
  total: number;
}

export interface PriceAdjustmentLog {
  id: string;
  store_id: StoreId;
  adjustment_batch_id: string;
  product_id: string;
  product_name_snapshot: string;
  previous_price: number;
  new_price: number;
  adjustment_amount: number;
  created_at: string;
}

export interface BulkPriceAdjustmentResult {
  updated_count: number;
  adjustment_batch_id: string;
  adjustment_amount: number;
  created_at: string;
  items: {
    product_id: string;
    product_name: string;
    previous_price: number;
    new_price: number;
    adjustment_amount: number;
  }[];
}


