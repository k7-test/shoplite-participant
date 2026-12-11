import type Database from "better-sqlite3";
import type { OrderItemRow, OrderRow } from "../db/models.js";
import { reverseOrderPoints } from "./points.js";

export class OrderError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "OrderError";
  }
}

export interface OrderHistory extends OrderRow {
  items: OrderItemRow[];
}

export function listOrders(db: Database.Database, memberId: number): OrderHistory[] {
  const orders = db.prepare(`
    SELECT * FROM orders WHERE member_id = ? ORDER BY ordered_at DESC, id DESC
  `).all(memberId) as OrderRow[];
  const queryItems = db.prepare("SELECT * FROM order_item WHERE order_id = ? ORDER BY id");
  return orders.map((order) => ({
    ...order,
    items: queryItems.all(order.id) as OrderItemRow[],
  }));
}

export function cancelOrder(db: Database.Database, memberId: number, orderId: number, now: number): void {
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    throw new OrderError("注文が見つかりません", 404);
  }
  if (!Number.isSafeInteger(now)) {
    throw new Error("現在時刻が不正です");
  }
  db.transaction(() => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ? AND member_id = ?")
      .get(orderId, memberId) as OrderRow | undefined;
    if (!order) throw new OrderError("注文が見つかりません", 404);
    if (order.status === "cancelled") return;
    if (order.status === "shipped") throw new OrderError("発送済みの注文はキャンセルできません", 409);
    if (order.status === "pending") throw new OrderError("処理中の注文は完了後に確認してください", 409);
    if (order.stock_committed === 1) {
      const items = db.prepare("SELECT sku_id, quantity FROM order_item WHERE order_id = ?")
        .all(orderId) as { sku_id: number; quantity: number }[];
      const restore = db.prepare("UPDATE stock SET on_hand = on_hand + ? WHERE sku_id = ?");
      for (const item of items) {
        restore.run(item.quantity, item.sku_id);
      }
    }
    reverseOrderPoints(db, memberId, orderId, now);
    db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = ?, stock_committed = 0 WHERE id = ?")
      .run(now, orderId);
  })();
}
