import type Database from "better-sqlite3";
import type { CartItemRow, MemberRow, PriceSource } from "../db/models.js";
import type { CartConditions } from "../middleware/session.js";
import { validateCoupons } from "./coupons.js";
import { getPointBalance, validatePoints } from "./points.js";

export class CartError extends Error {
  constructor(message: string, public readonly status = 422) {
    super(message);
    this.name = "CartError";
  }
}

export interface CartItem extends CartItemRow {
  product_id: number;
  product_name: string;
  color: string;
  size: string;
  regular_price_yen: number;
  sale_price_yen: number | null;
}

export function getCartItems(db: Database.Database, memberId: number): CartItem[] {
  return db.prepare(`
    SELECT cart_item.*, product.id AS product_id, product.name AS product_name,
      product.regular_price_yen, product.sale_price_yen, sku.color, sku.size
    FROM cart_item JOIN sku ON sku.id = cart_item.sku_id
    JOIN product ON product.id = sku.product_id
    WHERE cart_item.member_id = ? ORDER BY cart_item.id
  `).all(memberId) as CartItem[];
}

function validateQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new CartError("数量は1以上の整数で入力してください");
  }
}

function updateItem(
  db: Database.Database,
  memberId: number,
  skuId: number,
  quantity: number,
  now: number,
  item: CartItemRow | undefined,
): void {
  validateQuantity(quantity);
  const sku = db.prepare(`
    SELECT sku.product_id, stock.on_hand, stock.reserved
    FROM sku JOIN stock ON stock.sku_id = sku.id WHERE sku.id = ?
  `).get(skuId) as { product_id: number; on_hand: number; reserved: number } | undefined;
  if (!sku) {
    throw new CartError("商品が見つかりません");
  }
  const total = db.prepare(`
    SELECT COALESCE(SUM(cart_item.quantity), 0) AS quantity
    FROM cart_item JOIN sku ON sku.id = cart_item.sku_id
    WHERE cart_item.member_id = ? AND sku.product_id = ?
  `).get(memberId, sku.product_id) as { quantity: number };
  if (total.quantity - (item?.quantity ?? 0) + quantity > 5) {
    throw new CartError("同じ商品は合計5点までです");
  }
  if (item?.is_reserved === 1 && item.expires_at <= now) {
    throw new CartError("仮押さえの解放を待ってから再度お試しください", 409);
  }
  const change = quantity - (item?.is_reserved === 1 ? item.quantity : 0);
  if (change > sku.on_hand - sku.reserved) {
    throw new CartError("販売可能な在庫が不足しています");
  }
  db.prepare("UPDATE stock SET reserved = reserved + ? WHERE sku_id = ?").run(change, skuId);
  if (item) {
    const reservedAt = item.is_reserved === 1 ? item.reserved_at : now;
    const expiresAt = item.is_reserved === 1 ? item.expires_at : now + 30 * 60 * 1000;
    db.prepare(`
      UPDATE cart_item SET quantity = ?, is_reserved = 1, reserved_at = ?, expires_at = ?
      WHERE id = ? AND member_id = ?
    `).run(quantity, reservedAt, expiresAt, item.id, memberId);
  } else {
    db.prepare(`
      INSERT INTO cart_item (member_id, sku_id, quantity, is_reserved, reserved_at, expires_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(memberId, skuId, quantity, now, now + 30 * 60 * 1000);
  }
}

export function addCartItem(db: Database.Database, memberId: number, skuId: number, quantity: number, now: number): void {
  validateQuantity(quantity);
  db.transaction(() => {
    const item = db.prepare("SELECT * FROM cart_item WHERE member_id = ? AND sku_id = ?")
      .get(memberId, skuId) as CartItemRow | undefined;
    updateItem(db, memberId, skuId, (item?.quantity ?? 0) + quantity, now, item);
  })();
}

export function changeCartItem(db: Database.Database, memberId: number, itemId: number, quantity: number, now: number): void {
  db.transaction(() => {
    const item = db.prepare("SELECT * FROM cart_item WHERE id = ? AND member_id = ?")
      .get(itemId, memberId) as CartItemRow | undefined;
    if (!item) {
      throw new CartError("カートの明細が見つかりません", 404);
    }
    updateItem(db, memberId, item.sku_id, quantity, now, item);
  })();
}

export function deleteCartItem(db: Database.Database, memberId: number, itemId: number): void {
  db.transaction(() => {
    const item = db.prepare("SELECT * FROM cart_item WHERE id = ? AND member_id = ?")
      .get(itemId, memberId) as CartItemRow | undefined;
    if (!item) {
      throw new CartError("カートの明細が見つかりません", 404);
    }
    if (item.is_reserved === 1) {
      db.prepare("UPDATE stock SET reserved = reserved - ? WHERE sku_id = ?").run(item.quantity, item.sku_id);
    }
    db.prepare("DELETE FROM cart_item WHERE id = ? AND member_id = ?").run(itemId, memberId);
  })();
}

function safeAmount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CartError("金額が計算可能な範囲を超えています");
  }
  return value;
}

export function calcTmp(price: number): number {
  return Math.floor(price * 0.9);
}

export function estimateCart(
  db: Database.Database,
  member: MemberRow,
  conditions: CartConditions,
  now: number,
) {
  if (!["honshu", "hokkaido", "okinawa"].includes(conditions.region)) {
    throw new CartError("配送地域を選択してください");
  }
  const items = getCartItems(db, member.id);
  const coupons = validateCoupons(db, conditions.couponCodes, now);
  const discount = coupons.find((coupon) => coupon.kind !== "shipping");
  const shippingCoupon = coupons.find((coupon) => coupon.kind === "shipping");
  let regularTotalYen = 0;
  let catalogTotalYen = 0;
  for (const item of items) {
    regularTotalYen = safeAmount(regularTotalYen + safeAmount(item.regular_price_yen * item.quantity));
    catalogTotalYen = safeAmount(catalogTotalYen + safeAmount((item.sale_price_yen ?? item.regular_price_yen) * item.quantity));
  }
  const catalog100 = safeAmount(catalogTotalYen * 100);
  let coupon100 = catalog100;
  if (discount?.kind === "percentage") {
    coupon100 = safeAmount(regularTotalYen * (100 - discount.value));
  } else if (discount?.kind === "fixed") {
    coupon100 = safeAmount(Math.max(0, regularTotalYen - discount.value) * 100);
  }
  const priceSource: PriceSource = discount && coupon100 < catalog100 ? "coupon" : "catalog";
  let subtotalYen = catalogTotalYen;
  if (priceSource === "coupon" && discount?.kind === "percentage") {
    subtotalYen = 0;
    for (const item of items) {
      const line100 = safeAmount(safeAmount(item.regular_price_yen * item.quantity) * (100 - discount.value));
      subtotalYen = safeAmount(subtotalYen + Math.floor(safeAmount(line100 + 50) / 100));
    }
  } else if (priceSource === "coupon" && discount?.kind === "fixed") {
    subtotalYen = Math.max(0, regularTotalYen - discount.value);
  }
  let shippingYen: number;
  if (member.rank === "gold" || shippingCoupon || regularTotalYen >= 5000) {
    shippingYen = 0;
  } else {
    shippingYen = conditions.region === "honshu" ? 600 : 1200;
  }
  const balance = getPointBalance(db, member.id);
  validatePoints(conditions.pointsUsed, balance, subtotalYen);
  const rate = member.rank === "gold" ? 3 : member.rank === "silver" ? 2 : 1;
  const pointsAwarded = Math.floor(safeAmount(safeAmount(subtotalYen * 10) * rate) / 1100);
  const totalYen = safeAmount(safeAmount(subtotalYen + shippingYen) - conditions.pointsUsed);
  return {
    items, regularTotalYen, subtotalYen, shippingYen, pointsUsed: conditions.pointsUsed,
    pointsAwarded, totalYen, balance, priceSource,
    discountCouponCode: priceSource === "coupon" ? discount?.code ?? null : null,
    shippingCouponCode: shippingCoupon?.code ?? null,
    canCheckout: items.length > 0 && items.every((item) => item.is_reserved === 1 && item.expires_at > now),
  };
}
