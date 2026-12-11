import type { NextFunction, Request, Response } from "express";
import type Database from "better-sqlite3";
import type { MemberRow, Region } from "../db/models.js";

export interface CartConditions {
  region: Region;
  couponCodes: string[];
  pointsUsed: number;
}

declare module "express-session" {
  interface SessionData {
    memberId?: number;
    cartConditions?: CartConditions;
    quote?: unknown;
    message?: string;
  }
}

declare global {
  namespace Express {
    interface Request {
      currentMember?: MemberRow;
    }
  }
}

export function loadCurrentMember(req: Request, _res: Response, next: NextFunction): void {
  if (req.session.memberId === undefined) {
    next();
    return;
  }
  const db: Database.Database = req.app.locals.db;
  const member = db.prepare("SELECT * FROM member WHERE id = ?").get(req.session.memberId) as MemberRow | undefined;
  if (member) {
    req.currentMember = member;
    next();
    return;
  }
  req.session.regenerate((error) => {
    if (error) {
      next(error);
      return;
    }
    next();
  });
}

export function requireMember(req: Request, res: Response, next: NextFunction): void {
  if (req.currentMember) {
    next();
    return;
  }
  if (req.method === "GET") {
    req.session.message = "ログインしてください";
    res.redirect(303, "/");
    return;
  }
  res.status(401).send("ログインしてください");
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.currentMember?.role !== "admin") {
    res.status(403).send("管理担当のみ利用できます");
    return;
  }
  next();
}
