import { Router } from "express";
import type { Request, Response } from "express";
import type Database from "better-sqlite3";
import { loadCurrentMember } from "../middleware/session.js";
import { getProduct, getProductSkus, listProducts } from "../services/catalog.js";

const router = Router();
router.use(loadCurrentMember);

export function renderProducts(
  req: Request,
  res: Response,
  options: {
    error?: string; form?: "register" | "login"; field?: "email" | "displayName" | "password";
    email?: string; displayName?: string;
  } = {},
): void {
  const db: Database.Database = req.app.locals.db;
  const message = req.session.message;
  delete req.session.message;
  res.render("products", {
    products: listProducts(db),
    member: req.currentMember,
    demoPassword: req.app.locals.demoPassword,
    message,
    error: options.error,
    form: options.form,
    field: options.field,
    email: options.email ?? "",
    displayName: options.displayName ?? "",
  });
}

router.get("/", (req, res) => renderProducts(req, res));

router.get("/products/:productId", (req, res) => {
  const value = req.params.productId;
  const productId = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(productId) || productId < 1) {
    res.status(400).send("商品番号が不正です");
    return;
  }
  const db: Database.Database = req.app.locals.db;
  const product = getProduct(db, productId);
  if (!product) {
    res.status(404).send("商品が見つかりません");
    return;
  }
  res.render("product", { product, skus: getProductSkus(db, productId), member: req.currentMember });
});

export default router;
