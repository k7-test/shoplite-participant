import type Database from "better-sqlite3";
import type { DailySalesRow } from "../db/models.js";

const JAPAN_OFFSET = 9 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export function japanDate(now: number): string {
  if (!Number.isSafeInteger(now) || !Number.isFinite(new Date(now + JAPAN_OFFSET).getTime())) {
    throw new Error("現在時刻が不正です");
  }
  const date = new Date(now + JAPAN_OFFSET);
  const year = date.getUTCFullYear();
  if (year < 1 || year > 9999) {
    throw new Error("日付が範囲外です");
  }
  return `${String(year).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function previousJapanDate(now: number): string {
  return japanDate(now - DAY);
}

export function calculateSales(db: Database.Database, now: number, salesDate = previousJapanDate(now)): DailySalesRow {
  if (!Number.isSafeInteger(now)) {
    throw new Error("現在時刻が不正です");
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(salesDate);
  if (!match) {
    throw new Error("集計日は YYYY-MM-DD で指定してください");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error("集計日には存在する日付を指定してください");
  }
  const start = date.getTime() - JAPAN_OFFSET;
  return db.transaction(() => {
    const totals = db.prepare(`
      SELECT COUNT(*) AS order_count, COALESCE(SUM(total_yen), 0) AS total_yen
      FROM orders
      WHERE ordered_at >= ? AND ordered_at < ? AND status IN ('paid', 'shipped')
    `).get(start, start + DAY) as { order_count: number; total_yen: number };
    if (!Number.isSafeInteger(totals.order_count) || !Number.isSafeInteger(totals.total_yen)) {
      throw new Error("集計値が計算可能な範囲を超えています");
    }
    db.prepare(`
      INSERT INTO daily_sales (sales_date, order_count, total_yen, calculated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(sales_date) DO UPDATE SET
        order_count = excluded.order_count, total_yen = excluded.total_yen,
        calculated_at = excluded.calculated_at
    `).run(salesDate, totals.order_count, totals.total_yen, now);
    return { sales_date: salesDate, ...totals, calculated_at: now };
  })();
}
