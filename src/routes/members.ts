import { Router } from "express";
import type Database from "better-sqlite3";
import { loadCurrentMember } from "../middleware/session.js";
import { authenticateMember, MemberError, registerMember } from "../services/members.js";
import { renderProducts } from "./catalog.js";

const router = Router();
router.use(loadCurrentMember);

router.post("/members", (req, res, next) => {
  const { email, displayName, password } = req.body ?? {};
  if (typeof email !== "string" || typeof displayName !== "string" || typeof password !== "string") {
    res.status(422);
    renderProducts(req, res, { error: "入力内容を確認してください", form: "register" });
    return;
  }
  try {
    const db: Database.Database = req.app.locals.db;
    registerMember(db, email, displayName, password, Date.now());
    req.session.message = "会員登録が完了しました。ログインしてください";
    res.redirect(303, "/");
  } catch (error) {
    if (!(error instanceof MemberError)) {
      next(error);
      return;
    }
    res.status(error.status);
    renderProducts(req, res, { error: error.message, form: "register", field: error.field, email, displayName });
  }
});

router.post("/login", (req, res, next) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string") {
    res.status(422);
    renderProducts(req, res, { error: "入力内容を確認してください", form: "login" });
    return;
  }
  try {
    const db: Database.Database = req.app.locals.db;
    const member = authenticateMember(db, email, password);
    req.session.regenerate((error) => {
      if (error) {
        next(error);
        return;
      }
      req.session.memberId = member.id;
      res.redirect(303, "/");
    });
  } catch (error) {
    if (!(error instanceof MemberError)) {
      next(error);
      return;
    }
    res.status(error.status);
    renderProducts(req, res, { error: error.message, form: "login", field: error.field, email });
  }
});

router.post("/logout", (req, res, next) => {
  req.session.destroy((error) => {
    if (error) {
      next(error);
      return;
    }
    res.redirect(303, "/");
  });
});

export default router;
