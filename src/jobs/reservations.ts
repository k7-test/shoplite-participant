import type Database from "better-sqlite3";

export function releaseReservations(db: Database.Database, now: number): number {
  if (!Number.isSafeInteger(now)) {
    throw new Error("現在時刻が不正です");
  }
  return db.transaction(() => {
    const items = db.prepare(`
      SELECT id, sku_id, quantity FROM cart_item
      WHERE is_reserved = 1 AND expires_at <= ?
    `).all(now) as { id: number; sku_id: number; quantity: number }[];
    const updateStock = db.prepare("UPDATE stock SET reserved = reserved - ? WHERE sku_id = ?");
    const updateItem = db.prepare("UPDATE cart_item SET is_reserved = 0 WHERE id = ?");
    for (const item of items) {
      updateStock.run(item.quantity, item.sku_id);
      updateItem.run(item.id);
    }
    return items.length;
  })();
}
