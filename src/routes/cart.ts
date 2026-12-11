import { Router } from "express";
import type { Request, Response } from "express";
import type Database from "better-sqlite3";
import type { MemberRow } from "../db/models.js";
import { loadCurrentMember, requireMember } from "../middleware/session.js";
import type { CartConditions } from "../middleware/session.js";
import { addCartItem, CartError, changeCartItem, deleteCartItem, estimateCart, getCartItems } from "../services/cart.js";
import { CouponError } from "../services/coupons.js";
import { PointsError } from "../services/points.js";

const router = Router();
router.use(loadCurrentMember, requireMember);

function memberOf(req: Request): MemberRow {
  if (!req.currentMember) {
    throw new Error("会員情報がありません");
  }
  return req.currentMember;
}

function integer(value: unknown, min: number): number {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new CartError("整数を入力してください");
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min) {
    throw new CartError("整数が指定可能な範囲外です");
  }
  return result;
}

function itemId(value: string): number {
  try {
    return integer(value, 1);
  } catch (error) {
    if (!(error instanceof CartError)) throw error;
    throw new CartError("カートの明細が見つかりません", 404);
  }
}

interface FormValues {
  region: string;
  couponCodes: string;
  pointsUsed: string;
}

function renderCart(
  req: Request,
  res: Response,
  error?: string,
  form?: FormValues,
  errorField?: "region" | "couponCodes" | "pointsUsed",
  errorItemId?: string,
  attemptedQuantity?: string,
  errorProductId?: number,
): void {
  const db: Database.Database = req.app.locals.db;
  const member = memberOf(req);
  const conditions = req.session.cartConditions ?? { region: "honshu", couponCodes: [], pointsUsed: 0 };
  const values = form ?? {
    region: conditions.region,
    couponCodes: conditions.couponCodes.join(", "),
    pointsUsed: String(conditions.pointsUsed),
  };
  const now = Date.now();
  let estimate: ReturnType<typeof estimateCart> | undefined;
  let estimateError: string | undefined;
  if (!form) {
    try {
      estimate = estimateCart(db, member, conditions, now);
    } catch (caught) {
      if (!(caught instanceof CouponError || caught instanceof PointsError || caught instanceof CartError)) throw caught;
      estimateError = caught.message;
    }
  }
  const message = req.session.message;
  delete req.session.message;
  res.render("cart", {
    member, items: getCartItems(db, member.id), estimate, error, estimateError, values, message, now,
    errorField, errorItemId, attemptedQuantity, errorProductId,
  });
}

function handleCartError(
  req: Request,
  res: Response,
  error: unknown,
  attemptedQuantity?: string,
  errorProductId?: number,
): void {
  if (!(error instanceof CartError || error instanceof CouponError || error instanceof PointsError)) throw error;
  const status = error instanceof CartError || error instanceof CouponError ? error.status : 422;
  if (status === 404) {
    res.status(404).send(error.message);
    return;
  }
  res.status(status);
  const errorItemId = typeof req.params.itemId === "string" ? req.params.itemId : undefined;
  renderCart(req, res, error.message, undefined, undefined, errorItemId, attemptedQuantity, errorProductId);
}

router.get("/", (req, res) => renderCart(req, res));

router.post("/items", (req, res, next) => {
  let errorProductId: number | undefined;
  try {
    const db: Database.Database = req.app.locals.db;
    const skuId = integer(req.body?.skuId, 1);
    const sku = db.prepare("SELECT product_id FROM sku WHERE id = ?").get(skuId) as { product_id: number } | undefined;
    errorProductId = sku?.product_id;
    addCartItem(db, memberOf(req).id, skuId, integer(req.body?.quantity, 1), Date.now());
    delete req.session.quote;
    res.redirect(303, "/cart");
  } catch (error) {
    try { handleCartError(req, res, error, undefined, errorProductId); } catch (unexpected) { next(unexpected); }
  }
});

router.post("/items/:itemId", (req, res, next) => {
  try {
    const db: Database.Database = req.app.locals.db;
    changeCartItem(db, memberOf(req).id, itemId(req.params.itemId), integer(req.body?.quantity, 1), Date.now());
    delete req.session.quote;
    req.session.message = "カートを更新しました";
    res.redirect(303, "/cart");
  } catch (error) {
    const attemptedQuantity = typeof req.body?.quantity === "string" ? req.body.quantity : undefined;
    try { handleCartError(req, res, error, attemptedQuantity); } catch (unexpected) { next(unexpected); }
  }
});

router.post("/items/:itemId/delete", (req, res, next) => {
  try {
    const db: Database.Database = req.app.locals.db;
    deleteCartItem(db, memberOf(req).id, itemId(req.params.itemId));
    delete req.session.quote;
    res.redirect(303, "/cart");
  } catch (error) {
    try { handleCartError(req, res, error); } catch (unexpected) { next(unexpected); }
  }
});

router.post("/estimate", (req, res, next) => {
  const values: FormValues = {
    region: typeof req.body?.region === "string" ? req.body.region : "",
    couponCodes: typeof req.body?.couponCodes === "string" ? req.body.couponCodes : "",
    pointsUsed: typeof req.body?.pointsUsed === "string" ? req.body.pointsUsed : "",
  };
  let errorField: "region" | "couponCodes" | "pointsUsed" = "region";
  try {
    if (values.region !== "honshu" && values.region !== "hokkaido" && values.region !== "okinawa") {
      throw new CartError("配送地域を選択してください");
    }
    errorField = "couponCodes";
    if (typeof req.body?.couponCodes !== "string") {
      throw new CartError("表示条件を正しく入力してください");
    }
    errorField = "pointsUsed";
    if (typeof req.body?.pointsUsed !== "string") {
      throw new CartError("表示条件を正しく入力してください");
    }
    const couponCodes = values.couponCodes.trim() === "" ? [] : values.couponCodes.split(",");
    const conditions: CartConditions = {
      region: values.region,
      couponCodes,
      pointsUsed: values.pointsUsed === "" ? 0 : integer(values.pointsUsed, 0),
    };
    const db: Database.Database = req.app.locals.db;
    estimateCart(db, memberOf(req), conditions, Date.now());
    conditions.couponCodes = couponCodes.map((code) => code.trim().toUpperCase());
    req.session.cartConditions = conditions;
    delete req.session.quote;
    res.redirect(303, "/cart");
  } catch (error) {
    if (error instanceof CartError || error instanceof CouponError || error instanceof PointsError) {
      res.status(422);
      if (error instanceof CouponError) errorField = "couponCodes";
      if (error instanceof PointsError) errorField = "pointsUsed";
      renderCart(req, res, error.message, values, errorField);
      return;
    }
    next(error);
  }
});

export default router;
