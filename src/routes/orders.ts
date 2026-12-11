import { randomBytes } from "node:crypto";
import { Router } from "express";
import type { Request, Response } from "express";
import type Database from "better-sqlite3";
import type { PaymentMode } from "../config.js";
import type { MemberRow } from "../db/models.js";
import { loadCurrentMember, requireMember } from "../middleware/session.js";
import { checkout, CheckoutError, getCheckoutCart } from "../services/checkout.js";
import type { CheckoutInput, CheckoutPreview } from "../services/checkout.js";
import { CouponError } from "../services/coupons.js";
import { cancelOrder, listOrders, OrderError } from "../services/orders.js";
import { PointsError } from "../services/points.js";

const router = Router();
router.use(["/checkout", "/orders"], loadCurrentMember, requireMember);

interface FormValues {
  recipientName: string;
  region: string;
  address: string;
  couponCodes: string;
  pointsUsed: string;
}

interface Quote {
  id: string;
  memberId: number;
  input: Omit<CheckoutInput, "now" | "paymentMode">;
  preview: CheckoutPreview;
}

function isQuote(value: unknown): value is Quote {
  return typeof value === "object" && value !== null &&
    "id" in value && typeof value.id === "string" &&
    "memberId" in value && typeof value.memberId === "number" &&
    "input" in value && typeof value.input === "object" && value.input !== null &&
    "preview" in value && typeof value.preview === "object" && value.preview !== null;
}

function memberOf(req: Request): MemberRow {
  if (!req.currentMember) throw new Error("会員情報がありません");
  return req.currentMember;
}

function defaultValues(req: Request): FormValues {
  const conditions = req.session.cartConditions;
  return {
    recipientName: "", region: conditions?.region ?? "honshu", address: "",
    couponCodes: conditions?.couponCodes.join(", ") ?? "", pointsUsed: String(conditions?.pointsUsed ?? 0),
  };
}

function renderCheckout(
  req: Request,
  res: Response,
  values: FormValues,
  options: { error?: string; field?: string; preview?: CheckoutPreview; quoteId?: string } = {},
): void {
  const db: Database.Database = req.app.locals.db;
  const items = getCheckoutCart(db, memberOf(req).id);
  res.render("checkout", {
    member: req.currentMember, items, values, error: options.error, field: options.field,
    preview: options.preview, quoteId: options.quoteId,
    mode: options.preview ? "confirmed" : "input",
    canCheckout: items.length > 0 && items.every((item) => item.is_reserved === 1 && item.expires_at > Date.now()),
  });
}

function parseForm(req: Request, values: FormValues): Omit<CheckoutInput, "now" | "paymentMode"> {
  const fields = ["recipientName", "region", "address", "couponCodes", "pointsUsed"] as const;
  for (const field of fields) {
    if (typeof req.body?.[field] !== "string") {
      throw new CheckoutError("入力内容を確認してください", 422, field);
    }
  }
  if (values.region !== "honshu" && values.region !== "hokkaido" && values.region !== "okinawa") {
    throw new CheckoutError("配送地域を選択してください", 422, "region");
  }
  if (values.pointsUsed !== "" && !/^[0-9]+$/.test(values.pointsUsed)) {
    throw new CheckoutError("利用ポイントは整数で入力してください", 422, "pointsUsed");
  }
  const pointsUsed = values.pointsUsed === "" ? 0 : Number(values.pointsUsed);
  if (!Number.isSafeInteger(pointsUsed)) {
    throw new CheckoutError("利用ポイントが指定可能な範囲外です", 422, "pointsUsed");
  }
  return {
    memberId: memberOf(req).id, recipientName: values.recipientName, region: values.region,
    address: values.address, couponCodes: values.couponCodes.trim() === "" ? [] : values.couponCodes.split(","),
    pointsUsed,
  };
}

function valuesFromBody(req: Request): FormValues {
  return {
    recipientName: typeof req.body?.recipientName === "string" ? req.body.recipientName : "",
    region: typeof req.body?.region === "string" ? req.body.region : "",
    address: typeof req.body?.address === "string" ? req.body.address : "",
    couponCodes: typeof req.body?.couponCodes === "string" ? req.body.couponCodes : "",
    pointsUsed: typeof req.body?.pointsUsed === "string" ? req.body.pointsUsed : "",
  };
}

router.get("/checkout", (req, res) => {
  const db: Database.Database = req.app.locals.db;
  const items = getCheckoutCart(db, memberOf(req).id);
  const now = Date.now();
  if (items.length === 0 || items.some((item) => item.is_reserved !== 1 || item.expires_at <= now)) {
    res.status(409);
    renderCheckout(req, res, defaultValues(req), { error: "カートを確認し、商品を確保してください" });
    return;
  }
  renderCheckout(req, res, defaultValues(req));
});

router.post("/checkout", (req, res, next) => {
  delete req.session.quote;
  const values = valuesFromBody(req);
  try {
    const db: Database.Database = req.app.locals.db;
    const input = parseForm(req, values);
    const paymentMode: PaymentMode = req.app.locals.paymentMode;
    const preview = checkout(db, { ...input, now: Date.now(), paymentMode, mode: "preview" });
    const quote: Quote = { id: randomBytes(24).toString("base64url"), memberId: input.memberId, input, preview };
    req.session.quote = quote;
    renderCheckout(req, res, values, { preview, quoteId: quote.id });
  } catch (error) {
    if (!(error instanceof CheckoutError || error instanceof CouponError || error instanceof PointsError)) {
      next(error);
      return;
    }
    const field = error instanceof CheckoutError ? error.field
      : error instanceof CouponError ? "couponCodes" : "pointsUsed";
    res.status(error instanceof CheckoutError || error instanceof CouponError ? error.status : 422);
    renderCheckout(req, res, values, { error: error.message, field });
  }
});

router.post("/orders", (req, res, next) => {
  const quote = req.session.quote;
  delete req.session.quote;
  if (!isQuote(quote) || quote.memberId !== memberOf(req).id ||
      typeof req.body?.quoteId !== "string" || req.body.quoteId !== quote.id) {
    res.status(409);
    renderCheckout(req, res, defaultValues(req), { error: "注文内容をもう一度確認してください" });
    return;
  }
  try {
    const db: Database.Database = req.app.locals.db;
    const paymentMode: PaymentMode = req.app.locals.paymentMode;
    const result = checkout(db, { ...quote.input, now: Date.now(), paymentMode, mode: "submit", preview: quote.preview });
    req.session.message = result.paymentResult === "failure"
      ? "決済に失敗しました。注文履歴を確認してください" : "注文が完了しました";
    res.redirect(303, "/orders");
  } catch (error) {
    if (!(error instanceof CheckoutError || error instanceof CouponError || error instanceof PointsError)) {
      next(error);
      return;
    }
    res.status(409);
    renderCheckout(req, res, {
      recipientName: quote.input.recipientName, region: quote.input.region, address: quote.input.address,
      couponCodes: quote.input.couponCodes.join(", "), pointsUsed: String(quote.input.pointsUsed),
    }, { error: `${error.message}。注文内容をもう一度確認してください` });
  }
});

router.get("/orders", (req, res) => {
  const db: Database.Database = req.app.locals.db;
  const message = req.session.message;
  delete req.session.message;
  res.render("orders", { member: req.currentMember, orders: listOrders(db, memberOf(req).id), message, error: undefined });
});

router.post("/orders/:orderId/cancel", (req, res, next) => {
  try {
    const id = /^[0-9]+$/.test(req.params.orderId) ? Number(req.params.orderId) : 0;
    const db: Database.Database = req.app.locals.db;
    cancelOrder(db, memberOf(req).id, id, Date.now());
    req.session.message = "注文をキャンセルしました";
    res.redirect(303, "/orders");
  } catch (error) {
    if (!(error instanceof OrderError)) {
      next(error);
      return;
    }
    if (error.status === 404) {
      res.status(404).send(error.message);
      return;
    }
    const db: Database.Database = req.app.locals.db;
    res.status(error.status).render("orders", {
      member: req.currentMember, orders: listOrders(db, memberOf(req).id), error: error.message, message: undefined,
    });
  }
});

export default router;
