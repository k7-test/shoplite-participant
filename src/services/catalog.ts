import type Database from "better-sqlite3";
import type { ProductRow, SkuRow } from "../db/models.js";

export interface CatalogSku extends SkuRow {
  on_hand: number;
  reserved: number;
  available: number;
}

export function listProducts(db: Database.Database): ProductRow[] {
  return db.prepare("SELECT * FROM product ORDER BY id").all() as ProductRow[];
}

export function getProduct(db: Database.Database, productId: number): ProductRow | undefined {
  return db.prepare("SELECT * FROM product WHERE id = ?").get(productId) as ProductRow | undefined;
}

export function getProductSkus(db: Database.Database, productId: number): CatalogSku[] {
  return db.prepare(`
    SELECT sku.*, stock.on_hand, stock.reserved, stock.on_hand - stock.reserved AS available
    FROM sku JOIN stock ON stock.sku_id = sku.id
    WHERE sku.product_id = ? ORDER BY sku.id
  `).all(productId) as CatalogSku[];
}
