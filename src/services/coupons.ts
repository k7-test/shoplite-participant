import type Database from "better-sqlite3";
import type { CouponKind, CouponRow } from "../db/models.js";

export class CouponError extends Error {
  constructor(message: string, public readonly status = 422) {
    super(message);
    this.name = "CouponError";
  }
}

export interface CouponInput {
  code: string;
  kind: CouponKind;
  value: number;
  maxUses: number;
  expiresAt: string;
}

function normalizeCode(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!normalized || normalized.includes(",")) {
    throw new CouponError("クーポンコードを入力してください");
  }
  return normalized;
}

export function parseCouponExpiry(value: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) {
    throw new CouponError("期限を日本時間で入力してください");
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText = "0", fraction = ""] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const millisecond = Number(fraction.padEnd(3, "0"));
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  if (
    year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day || date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second
  ) {
    throw new CouponError("存在する日時を入力してください");
  }
  return date.getTime() - 9 * 60 * 60 * 1000;
}

export function issueCoupon(db: Database.Database, input: CouponInput, now: number): CouponRow {
  const code = normalizeCode(input.code);
  if (
    !Number.isSafeInteger(input.value) || !Number.isSafeInteger(input.maxUses) ||
    input.maxUses < 1 ||
    (input.kind === "percentage" && (input.value < 1 || input.value > 100)) ||
    (input.kind === "fixed" && input.value < 1) ||
    (input.kind === "shipping" && input.value !== 0) ||
    !["percentage", "fixed", "shipping"].includes(input.kind)
  ) {
    throw new CouponError("クーポンの種別、値または利用上限が不正です");
  }
  const expiresAt = parseCouponExpiry(input.expiresAt);
  if (!Number.isSafeInteger(now) || expiresAt <= now) {
    throw new CouponError("期限は現在より後の日時を指定してください");
  }
  if (db.prepare("SELECT 1 FROM coupon WHERE code = ?").get(code)) {
    throw new CouponError("このクーポンコードは既に使われています", 409);
  }
  const result = db.prepare(`
    INSERT INTO coupon (code, kind, value, max_uses, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(code, input.kind, input.value, input.maxUses, expiresAt, now);
  return db.prepare("SELECT * FROM coupon WHERE id = ?").get(result.lastInsertRowid) as CouponRow;
}

export function validateCoupons(db: Database.Database, codes: string[], now: number): CouponRow[] {
  if (!Number.isSafeInteger(now)) {
    throw new Error("現在時刻が不正です");
  }
  const normalized = codes.map(normalizeCode);
  if (new Set(normalized).size !== normalized.length) {
    throw new CouponError("同じクーポンを重複して指定できません");
  }
  const coupons: CouponRow[] = [];
  for (const code of normalized) {
    const coupon = db.prepare("SELECT * FROM coupon WHERE code = ?").get(code) as CouponRow | undefined;
    if (!coupon) {
      throw new CouponError(`クーポン ${code} が見つかりません`);
    }
    if (now >= coupon.expires_at) {
      throw new CouponError(`クーポン ${code} の期限が切れています`);
    }
    const usage = db.prepare("SELECT COUNT(*) AS count FROM coupon_usage WHERE coupon_id = ?")
      .get(coupon.id) as { count: number };
    if (usage.count >= coupon.max_uses) {
      throw new CouponError(`クーポン ${code} は利用上限に達しています`);
    }
    coupons.push(coupon);
  }
  if (coupons.filter((coupon) => coupon.kind !== "shipping").length > 1) {
    throw new CouponError("割引クーポンは1枚まで指定できます");
  }
  if (coupons.filter((coupon) => coupon.kind === "shipping").length > 1) {
    throw new CouponError("送料無料クーポンは1枚まで指定できます");
  }
  return coupons;
}
