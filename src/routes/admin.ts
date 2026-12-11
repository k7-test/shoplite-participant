import { Router } from "express";
import type { Request, Response } from "express";
import type Database from "better-sqlite3";
import type { CouponKind, DailySalesRow } from "../db/models.js";
import { loadCurrentMember, requireAdmin, requireMember } from "../middleware/session.js";
import { CouponError, issueCoupon } from "../services/coupons.js";

const router = Router();
router.use(loadCurrentMember, requireMember, requireAdmin);

type Section = "stock" | "coupons" | "sales";

interface StockView {
  sku_id: number;
  product_name: string;
  color: string;
  size: string;
  on_hand: number;
  reserved: number;
}

interface CouponView {
  code: string;
  kind: CouponKind;
  value: number;
  max_uses: number;
  expires_at: number;
  uses: number;
}

interface CouponForm {
  code: string;
  kind: string;
  value: string;
  maxUses: string;
  expiresAt: string;
}

class AdminInputError extends Error {
  constructor(message: string, public readonly field: string, public readonly status = 422) {
    super(message);
  }
}

function integer(value: unknown, field: string, minimum: number): number {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new AdminInputError("整数を入力してください", field);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum) {
    throw new AdminInputError("指定可能な範囲の整数を入力してください", field);
  }
  return number;
}

function renderAdmin(
  req: Request,
  res: Response,
  section: Section,
  options: { error?: string; field?: string; skuId?: string; onHand?: string; form?: CouponForm } = {},
): void {
  const db: Database.Database = req.app.locals.db;
  const stocks = section === "stock" ? db.prepare(`
    SELECT sku.id AS sku_id, product.name AS product_name, sku.color, sku.size, stock.on_hand, stock.reserved
    FROM sku JOIN product ON product.id = sku.product_id
    JOIN stock ON stock.sku_id = sku.id ORDER BY product.id, sku.id
  `).all() as StockView[] : [];
  const coupons = section === "coupons" ? db.prepare(`
    SELECT coupon.code, coupon.kind, coupon.value, coupon.max_uses, coupon.expires_at,
      COUNT(coupon_usage.id) AS uses
    FROM coupon LEFT JOIN coupon_usage ON coupon_usage.coupon_id = coupon.id
    GROUP BY coupon.id ORDER BY coupon.id DESC
  `).all() as CouponView[] : [];
  const sales = section === "sales"
    ? db.prepare("SELECT * FROM daily_sales ORDER BY sales_date DESC").all() as DailySalesRow[]
    : [];
  res.render("admin", {
    member: req.currentMember, section, stocks, coupons, sales,
    error: options.error, field: options.field, skuId: options.skuId, onHand: options.onHand,
    form: options.form ?? { code: "", kind: "percentage", value: "", maxUses: "", expiresAt: "" },
  });
}

router.get("/stock", (req, res) => renderAdmin(req, res, "stock"));

router.post("/stock/:skuId", (req, res, next) => {
  try {
    let skuId: number;
    try {
      skuId = integer(req.params.skuId, "skuId", 1);
    } catch (error) {
      if (!(error instanceof AdminInputError)) throw error;
      throw new AdminInputError("商品が見つかりません", "skuId", 404);
    }
    const db: Database.Database = req.app.locals.db;
    db.transaction(() => {
      const stock = db.prepare("SELECT reserved FROM stock WHERE sku_id = ?").get(skuId) as { reserved: number } | undefined;
      if (!stock) throw new AdminInputError("商品が見つかりません", "skuId", 404);
      const onHand = integer(req.body?.onHand, "onHand", 0);
      if (onHand < stock.reserved) throw new AdminInputError("手持在庫は仮押さえ数以上にしてください", "onHand");
      db.prepare("UPDATE stock SET on_hand = ? WHERE sku_id = ?").run(onHand, skuId);
    })();
    res.redirect(303, "/admin/stock");
  } catch (error) {
    if (!(error instanceof AdminInputError)) {
      next(error);
      return;
    }
    if (error.status === 404) {
      res.status(404).send(error.message);
      return;
    }
    res.status(error.status);
    renderAdmin(req, res, "stock", {
      error: error.message, field: error.field, skuId: req.params.skuId,
      onHand: typeof req.body?.onHand === "string" ? req.body.onHand : "",
    });
  }
});

router.get("/coupons", (req, res) => renderAdmin(req, res, "coupons"));

router.post("/coupons", (req, res, next) => {
  const form: CouponForm = {
    code: typeof req.body?.code === "string" ? req.body.code : "",
    kind: typeof req.body?.kind === "string" ? req.body.kind : "",
    value: typeof req.body?.value === "string" ? req.body.value : "",
    maxUses: typeof req.body?.maxUses === "string" ? req.body.maxUses : "",
    expiresAt: typeof req.body?.expiresAt === "string" ? req.body.expiresAt : "",
  };
  try {
    if (form.kind !== "percentage" && form.kind !== "fixed" && form.kind !== "shipping") {
      throw new AdminInputError("クーポンの種別を選択してください", "kind");
    }
    const value = integer(form.value, "value", 0);
    const maxUses = integer(form.maxUses, "maxUses", 1);
    const db: Database.Database = req.app.locals.db;
    issueCoupon(db, { ...form, kind: form.kind, value, maxUses }, Date.now());
    res.redirect(303, "/admin/coupons");
  } catch (error) {
    if (!(error instanceof AdminInputError || error instanceof CouponError)) {
      next(error);
      return;
    }
    const field = error instanceof AdminInputError ? error.field
      : error.message.includes("コード") ? "code"
      : error.message.includes("期限") || error.message.includes("日時") ? "expiresAt" : "value";
    res.status(error.status);
    renderAdmin(req, res, "coupons", { error: error.message, field, form });
  }
});

router.get("/sales", (req, res) => renderAdmin(req, res, "sales"));

export default router;
