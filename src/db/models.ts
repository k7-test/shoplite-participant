export type MemberRank = "standard" | "silver" | "gold";
export type MemberRole = "member" | "admin";
export type OrderStatus = "pending" | "paid" | "payment_failed" | "cancelled" | "shipped";
export type Region = "honshu" | "hokkaido" | "okinawa";
export type PriceSource = "catalog" | "coupon";
export type PaymentResult = "success" | "failure" | "timeout";
export type CouponKind = "percentage" | "fixed" | "shipping";
export type PointKind = "opening" | "earn" | "spend" | "cancel_earn" | "cancel_spend";

export interface MemberRow {
  id: number;
  email: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  rank: MemberRank;
  role: MemberRole;
  created_at: number;
}

export interface ProductRow {
  id: number;
  name: string;
  description: string;
  regular_price_yen: number;
  sale_price_yen: number | null;
}

export interface SkuRow {
  id: number;
  product_id: number;
  color: string;
  size: string;
}

export interface StockRow {
  sku_id: number;
  on_hand: number;
  reserved: number;
}

export interface CartItemRow {
  id: number;
  member_id: number;
  sku_id: number;
  quantity: number;
  is_reserved: 0 | 1;
  reserved_at: number;
  expires_at: number;
}

export interface OrderRow {
  id: number;
  member_id: number;
  status: OrderStatus;
  ordered_at: number;
  cancelled_at: number | null;
  recipient_name: string;
  region: Region;
  address: string;
  member_rank: MemberRank;
  price_source: PriceSource;
  discount_coupon_code: string | null;
  shipping_coupon_code: string | null;
  regular_total_yen: number;
  subtotal_hundredths: number;
  subtotal_yen: number;
  shipping_yen: number;
  points_used: number;
  points_awarded: number;
  total_yen: number;
  stock_committed: 0 | 1;
}

export interface OrderItemRow {
  id: number;
  order_id: number;
  sku_id: number;
  product_name: string;
  color: string;
  size: string;
  regular_price_yen: number;
  sale_price_yen: number | null;
  quantity: number;
}

export interface PaymentRow {
  id: number;
  order_id: number;
  amount_yen: number;
  result: PaymentResult | null;
  requested_at: number;
  completed_at: number | null;
}

export interface CouponRow {
  id: number;
  code: string;
  kind: CouponKind;
  value: number;
  max_uses: number;
  expires_at: number;
  created_at: number;
}

export interface CouponUsageRow {
  id: number;
  coupon_id: number;
  order_id: number;
  used_at: number;
}

export interface PointLedgerRow {
  id: number;
  member_id: number;
  order_id: number | null;
  kind: PointKind;
  points: number;
  created_at: number;
}

export interface DailySalesRow {
  sales_date: string;
  order_count: number;
  total_yen: number;
  calculated_at: number;
}
