export enum OrderStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

export interface Product {
  id: string;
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
  quantity: number;
  subtotal: number;
}

export interface Order {
  id: string;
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
}

export interface ServerStatus {
  server_now: string;
  ist_date: string;
  is_blocked: boolean;
  has_ordered_today: boolean;
  today_order_id: string | null;
}

export interface StoreStatus {
  is_open: boolean;
  closed_message: string;
  pickup_location: string;
  reopen_at: string | null;
  updated_at?: string;
}

export interface CartItem {
  product_id: string;
  quantity: number;
}

export interface PlaceOrderResult {
  order_id: string;
  order_number: string;
  total_amount: number;
  status: OrderStatus;
  created_at: string;
}
