CREATE TABLE member (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  rank TEXT NOT NULL DEFAULT 'standard' CHECK (rank IN ('standard', 'silver', 'gold')),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  created_at INTEGER NOT NULL
);

CREATE TABLE product (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  regular_price_yen INTEGER NOT NULL CHECK (regular_price_yen >= 0),
  sale_price_yen INTEGER CHECK (
    sale_price_yen IS NULL OR
    (sale_price_yen >= 0 AND sale_price_yen <= regular_price_yen)
  )
);

CREATE TABLE sku (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES product (id),
  color TEXT NOT NULL,
  size TEXT NOT NULL,
  UNIQUE (product_id, color, size)
);

CREATE TABLE stock (
  sku_id INTEGER PRIMARY KEY REFERENCES sku (id),
  on_hand INTEGER NOT NULL CHECK (on_hand >= 0),
  reserved INTEGER NOT NULL CHECK (reserved >= 0 AND reserved <= on_hand)
);

CREATE TABLE cart_item (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES member (id),
  sku_id INTEGER NOT NULL REFERENCES sku (id),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  is_reserved INTEGER NOT NULL CHECK (is_reserved IN (0, 1)),
  reserved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (member_id, sku_id)
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES member (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'payment_failed', 'cancelled', 'shipped')),
  ordered_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  recipient_name TEXT NOT NULL,
  region TEXT NOT NULL CHECK (region IN ('honshu', 'hokkaido', 'okinawa')),
  address TEXT NOT NULL,
  member_rank TEXT NOT NULL CHECK (member_rank IN ('standard', 'silver', 'gold')),
  price_source TEXT NOT NULL CHECK (price_source IN ('catalog', 'coupon')),
  discount_coupon_code TEXT,
  shipping_coupon_code TEXT,
  regular_total_yen INTEGER NOT NULL CHECK (regular_total_yen >= 0),
  subtotal_hundredths INTEGER NOT NULL CHECK (subtotal_hundredths >= 0),
  subtotal_yen INTEGER NOT NULL CHECK (subtotal_yen >= 0),
  shipping_yen INTEGER NOT NULL CHECK (shipping_yen >= 0),
  points_used INTEGER NOT NULL CHECK (points_used >= 0 AND points_used <= subtotal_yen),
  points_awarded INTEGER NOT NULL CHECK (points_awarded >= 0),
  total_yen INTEGER NOT NULL CHECK (total_yen >= 0),
  stock_committed INTEGER NOT NULL DEFAULT 0 CHECK (stock_committed IN (0, 1))
);

CREATE TABLE order_item (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders (id),
  sku_id INTEGER NOT NULL REFERENCES sku (id),
  product_name TEXT NOT NULL,
  color TEXT NOT NULL,
  size TEXT NOT NULL,
  regular_price_yen INTEGER NOT NULL CHECK (regular_price_yen >= 0),
  sale_price_yen INTEGER CHECK (sale_price_yen IS NULL OR sale_price_yen >= 0),
  quantity INTEGER NOT NULL CHECK (quantity >= 1)
);

CREATE TABLE payment (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders (id),
  amount_yen INTEGER NOT NULL CHECK (amount_yen >= 0),
  result TEXT CHECK (result IS NULL OR result IN ('success', 'failure', 'timeout')),
  requested_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE TABLE coupon (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('percentage', 'fixed', 'shipping')),
  value INTEGER NOT NULL,
  max_uses INTEGER NOT NULL CHECK (max_uses >= 1),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (
    (kind = 'percentage' AND value BETWEEN 1 AND 100) OR
    (kind = 'fixed' AND value >= 1) OR
    (kind = 'shipping' AND value = 0)
  )
);

CREATE TABLE coupon_usage (
  id INTEGER PRIMARY KEY,
  coupon_id INTEGER NOT NULL REFERENCES coupon (id),
  order_id INTEGER NOT NULL REFERENCES orders (id),
  used_at INTEGER NOT NULL,
  UNIQUE (coupon_id, order_id)
);

CREATE TABLE point_ledger (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES member (id),
  order_id INTEGER REFERENCES orders (id),
  kind TEXT NOT NULL CHECK (kind IN ('opening', 'earn', 'spend', 'cancel_earn', 'cancel_spend')),
  points INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (order_id, kind)
);

CREATE TABLE daily_sales (
  sales_date TEXT PRIMARY KEY,
  order_count INTEGER NOT NULL CHECK (order_count >= 0),
  total_yen INTEGER NOT NULL CHECK (total_yen >= 0),
  calculated_at INTEGER NOT NULL
);
