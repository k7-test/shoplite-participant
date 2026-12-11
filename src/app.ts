import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { ErrorRequestHandler } from "express";
import session from "express-session";
import type { Config } from "./config.js";
import type Database from "better-sqlite3";
import adminRouter from "./routes/admin.js";
import cartRouter from "./routes/cart.js";
import catalogRouter from "./routes/catalog.js";
import membersRouter from "./routes/members.js";
import ordersRouter from "./routes/orders.js";

const viewsPath = fileURLToPath(new URL("./views", import.meta.url));
const productImagesPath = fileURLToPath(new URL("./assets/products", import.meta.url));

export function createApp(
  config: Config,
  db: Database.Database,
  demoPassword: string | null,
): express.Express {
  const app = express();
  app.set("view engine", "ejs");
  app.set("views", path.resolve(viewsPath));
  app.locals.db = db;
  app.locals.demoPassword = demoPassword;
  app.locals.paymentMode = config.paymentMode;

  app.use("/images/products", express.static(productImagesPath));
  app.use(express.urlencoded({ extended: false }));
  app.use(
    session({
      secret: randomBytes(32).toString("hex"),
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true },
    }),
  );

  app.use("/", catalogRouter);
  app.use("/", membersRouter);
  app.use("/cart", cartRouter);
  app.use("/", ordersRouter);
  app.use("/admin", adminRouter);

  const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    console.error("リクエストの処理に失敗しました", error instanceof Error ? error.stack ?? error.message : error);
    if (res.headersSent) {
      next(error);
      return;
    }
    const status = typeof error === "object" && error !== null && "status" in error &&
      typeof error.status === "number" && Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status : 500;
    res.status(status).render("error");
  };
  app.use(handleError);

  return app;
}
