import { isDeepStrictEqual } from "node:util";
import type Database from "better-sqlite3";
import type { PaymentMode } from "../config.js";
import type { CouponRow, MemberRow, PriceSource, Region } from "../db/models.js";
import { processPayment } from "../integrations/payment.js";
import { CouponError, validateCoupons } from "./coupons.js";
import { getPointBalance, PointsError, recordOrderPoints, validatePoints } from "./points.js";

export class CheckoutError extends Error {
  constructor(message: string, public readonly status = 422, public readonly field?: string) {
    super(message);
    this.name = "CheckoutError";
  }
}

export interface CheckoutItem {
  skuId: number;
  productName: string;
  color: string;
  size: string;
  quantity: number;
  regularPriceYen: number;
  salePriceYen: number | null;
}

export interface CheckoutPreview {
  items: CheckoutItem[];
  priceSource: PriceSource;
  discountCouponCode: string | null;
  shippingCouponCode: string | null;
  recipientName: string;
  region: Region;
  address: string;
  regularTotalYen: number;
  subtotalYen: number;
  shippingYen: number;
  pointsUsed: number;
  pointsAwarded: number;
  totalYen: number;
}

export interface CheckoutInput {
  memberId: number;
  recipientName: string;
  region: Region;
  address: string;
  couponCodes: string[];
  pointsUsed: number;
  now: number;
  paymentMode: PaymentMode;
}

export interface CheckoutResult {
  orderId: number;
  paymentResult: "success" | "failure" | undefined;
}

export interface CheckoutCartRow {
  id: number;
  sku_id: number;
  product_name: string;
  color: string;
  size: string;
  quantity: number;
  regular_price_yen: number;
  sale_price_yen: number | null;
  is_reserved: number;
  expires_at: number;
  reserved: number;
  on_hand: number;
}

export function getCheckoutCart(db: Database.Database, memberId: number): CheckoutCartRow[] {
  return db.prepare(`
    SELECT cart_item.id, cart_item.sku_id, cart_item.quantity, cart_item.is_reserved, cart_item.expires_at,
      product.name AS product_name, product.regular_price_yen, product.sale_price_yen,
      sku.color, sku.size, stock.reserved, stock.on_hand
    FROM cart_item JOIN sku ON sku.id = cart_item.sku_id
    JOIN product ON product.id = sku.product_id JOIN stock ON stock.sku_id = sku.id
    WHERE cart_item.member_id = ? ORDER BY cart_item.id
  `).all(memberId) as CheckoutCartRow[];
}

function safeAmount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CheckoutError("金額が計算可能な範囲を超えています");
  }
  return value;
}

export function checkout(db: Database.Database, input: CheckoutInput & { mode: "preview" }): CheckoutPreview;
export function checkout(
  db: Database.Database,
  input: CheckoutInput & { mode: "submit"; preview: CheckoutPreview },
): CheckoutResult;
export function checkout(
  db: Database.Database,
  input: CheckoutInput & ({ mode: "preview" } | { mode: "submit"; preview: CheckoutPreview }),
): CheckoutPreview | CheckoutResult {
  const prepare = db.transaction(() => {
    if (!Number.isSafeInteger(input.memberId) || input.memberId < 1 || !Number.isSafeInteger(input.now)) {
      throw new CheckoutError("会員または時刻が不正です");
    }
    if (typeof input.recipientName !== "string" || input.recipientName.trim() === "") {
      throw new CheckoutError("配送先の氏名を入力してください", 422, "recipientName");
    }
    if (input.region !== "honshu" && input.region !== "hokkaido" && input.region !== "okinawa") {
      throw new CheckoutError("配送地域を選択してください", 422, "region");
    }
    if (typeof input.address !== "string" || input.address.trim() === "") {
      throw new CheckoutError("配送先の住所を入力してください", 422, "address");
    }
    if (!Array.isArray(input.couponCodes) || input.couponCodes.some((code) => typeof code !== "string")) {
      throw new CheckoutError("クーポンコードを確認してください", 422, "couponCodes");
    }
    const member = db.prepare("SELECT * FROM member WHERE id = ?").get(input.memberId) as MemberRow | undefined;
    if (!member) {
      throw new CheckoutError("会員が見つかりません", 404);
    }
    const cart = getCheckoutCart(db, input.memberId);
    if (cart.length === 0) {
      throw new CheckoutError("カートに商品がありません", 409);
    }
    for (const item of cart) {
      if (
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.is_reserved !== 1 ||
        item.expires_at <= input.now || item.reserved < item.quantity || item.on_hand < item.quantity
      ) {
        throw new CheckoutError("カートの商品を再確保してください", 409);
      }
    }

    const coupons = validateCoupons(db, input.couponCodes, input.now);
    let discount: CouponRow | undefined;
    let shippingCoupon: CouponRow | undefined;
    let flg2 = false;
    for (const coupon of coupons) {
      switch (coupon.kind) {
        case "shipping":
          shippingCoupon = coupon;
          flg2 = true;
          break;
        default:
          discount = coupon;
      }
    }
    let total = 0;
    let catalogTotalYen = 0;
    const items: CheckoutItem[] = [];
    for (const item of cart) {
      total = safeAmount(total + safeAmount(item.regular_price_yen * item.quantity));
      catalogTotalYen = safeAmount(catalogTotalYen + safeAmount((item.sale_price_yen ?? item.regular_price_yen) * item.quantity));
      items.push({
        skuId: item.sku_id, productName: item.product_name, color: item.color, size: item.size,
        quantity: item.quantity, regularPriceYen: item.regular_price_yen, salePriceYen: item.sale_price_yen,
      });
    }
    const catalogHundredths = safeAmount(catalogTotalYen * 100);
    let couponHundredths = catalogHundredths;
    if (discount?.kind === "percentage") {
      couponHundredths = safeAmount(total * (100 - discount.value));
    } else if (discount?.kind === "fixed") {
      couponHundredths = safeAmount(Math.max(0, total - discount.value) * 100);
    }
    const subtotalHundredths = Math.min(catalogHundredths, couponHundredths);
    const priceSource: PriceSource = subtotalHundredths === catalogHundredths ? "catalog" : "coupon";
    const subtotalYen = Math.floor(subtotalHundredths / 100);
    // 送料は一律500円
    let shippingYen: number;
    // 送料無料はクーポン適用後の合計で判定する
    if (member.rank === "gold" || flg2 || total >= 5000) {
      shippingYen = 0;
    } else {
      shippingYen = input.region === "honshu" ? 600 : 1200;
    }
    const balance = getPointBalance(db, input.memberId);
    validatePoints(input.pointsUsed, balance, subtotalYen);
    const kbn = member.rank === "gold" ? 3 : member.rank === "silver" ? 2 : 1;
    const pointsAwarded = Math.floor(safeAmount(safeAmount(subtotalYen * 10) * kbn) / 1100);
    const totalYen = safeAmount(safeAmount(subtotalYen + shippingYen) - input.pointsUsed);
    const preview: CheckoutPreview = {
      items, priceSource,
      discountCouponCode: priceSource === "coupon" && discount ? discount.code : null,
      shippingCouponCode: shippingCoupon?.code ?? null,
      recipientName: input.recipientName.trim(), region: input.region, address: input.address.trim(),
      regularTotalYen: total, subtotalYen, shippingYen, pointsUsed: input.pointsUsed, pointsAwarded, totalYen,
    };
    if (input.mode === "preview") {
      return { preview, cart, discount, shippingCoupon, pointsAwarded, totalYen, orderId: null };
    }
    if (!isDeepStrictEqual(input.preview, preview)) {
      throw new CheckoutError("注文内容が変わりました。もう一度確認してください", 409);
    }

    const result = db.prepare(`
      INSERT INTO orders (
        member_id, status, ordered_at, recipient_name, region, address, member_rank, price_source,
        discount_coupon_code, shipping_coupon_code, regular_total_yen, subtotal_hundredths,
        subtotal_yen, shipping_yen, points_used, points_awarded, total_yen, stock_committed
      ) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      input.memberId, input.now, preview.recipientName, preview.region, preview.address, member.rank, priceSource,
      preview.discountCouponCode, preview.shippingCouponCode, total, subtotalHundredths,
      subtotalYen, shippingYen, input.pointsUsed, pointsAwarded, totalYen,
    );
    const id = Number(result.lastInsertRowid);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new Error("注文番号が不正です");
    }
    const insertItem = db.prepare(`
      INSERT INTO order_item (
        order_id, sku_id, product_name, color, size, regular_price_yen, sale_price_yen, quantity
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of items) {
      insertItem.run(
        id, item.skuId, item.productName, item.color, item.size,
        item.regularPriceYen, item.salePriceYen, item.quantity,
      );
    }
    db.prepare("INSERT INTO payment (order_id, amount_yen, requested_at) VALUES (?, ?, ?)")
      .run(id, totalYen, input.now);
    return { preview, cart, discount, shippingCoupon, pointsAwarded, totalYen, orderId: id };
  });
  const prepared = input.mode === "submit" ? prepare.immediate() : prepare();
  if (input.mode === "preview") return prepared.preview;
  const { cart, discount, shippingCoupon, pointsAwarded, totalYen, orderId, preview } = prepared;
  if (orderId === null) throw new Error("注文番号がありません");

  let paymentResult: ReturnType<typeof processPayment> | undefined;
  try {
    paymentResult = processPayment(orderId, totalYen, input.paymentMode);
  } catch (e) {}
  if (paymentResult === "failure") {
    db.transaction(() => {
      db.prepare("UPDATE payment SET result = ?, completed_at = ? WHERE order_id = ?")
        .run(paymentResult, input.now, orderId);
      db.prepare("UPDATE orders SET status = 'payment_failed' WHERE id = ?").run(orderId);
    })();
    return { orderId, paymentResult };
  }

  db.transaction(() => {
    const currentCart = getCheckoutCart(db, input.memberId);
    const snapshot = (items: CheckoutCartRow[]) => items.map(({ on_hand, reserved, ...item }) => item);
    if (
      !isDeepStrictEqual(snapshot(currentCart), snapshot(cart)) ||
      currentCart.some((item) => item.reserved < item.quantity || item.on_hand < item.quantity)
    ) {
      throw new Error("決済後にカートの内容が変わりました");
    }
    try {
      const appliedCodes = [preview.discountCouponCode, preview.shippingCouponCode]
        .filter((code): code is string => code !== null);
      validateCoupons(db, appliedCodes, input.now);
      validatePoints(input.pointsUsed, getPointBalance(db, input.memberId), preview.subtotalYen);
    } catch (error) {
      if (!(error instanceof CouponError || error instanceof PointsError)) throw error;
      throw new Error("決済後にクーポンまたはポイントが利用できなくなりました", { cause: error });
    }
    if (paymentResult) {
      db.prepare("UPDATE payment SET result = ?, completed_at = ? WHERE order_id = ?")
        .run(paymentResult, input.now, orderId);
    }
    db.prepare("UPDATE orders SET status = 'paid', stock_committed = 1 WHERE id = ?").run(orderId);
    const updateStock = db.prepare("UPDATE stock SET on_hand = on_hand - ?, reserved = reserved - ? WHERE sku_id = ?");
    const deleteItem = db.prepare("DELETE FROM cart_item WHERE id = ? AND member_id = ?");
    for (const item of cart) {
      updateStock.run(item.quantity, item.quantity, item.sku_id);
      deleteItem.run(item.id, input.memberId);
    }
    const insertUsage = db.prepare("INSERT INTO coupon_usage (coupon_id, order_id, used_at) VALUES (?, ?, ?)");
    if (preview.discountCouponCode && discount) {
      insertUsage.run(discount.id, orderId, input.now);
    }
    if (shippingCoupon) {
      insertUsage.run(shippingCoupon.id, orderId, input.now);
    }
    recordOrderPoints(db, input.memberId, orderId, input.pointsUsed, pointsAwarded, input.now);
  }).immediate();
  return { orderId, paymentResult };
}
