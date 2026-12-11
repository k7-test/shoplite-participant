import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import type { MemberRow } from "../db/models.js";

export class MemberError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly field: "email" | "displayName" | "password",
  ) {
    super(message);
    this.name = "MemberError";
  }
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new MemberError("メールアドレスを正しく入力してください", 422, "email");
  }
  return normalized;
}

export function registerMember(
  db: Database.Database,
  email: string,
  displayName: string,
  password: string,
  now: number,
): void {
  const normalizedEmail = normalizeEmail(email);
  const name = displayName.trim();
  if (!name) {
    throw new MemberError("表示名を入力してください", 422, "displayName");
  }
  if (!password.trim()) {
    throw new MemberError("パスワードを入力してください", 422, "password");
  }
  if (db.prepare("SELECT 1 FROM member WHERE email = ?").get(normalizedEmail)) {
    throw new MemberError("このメールアドレスは既に登録されています", 409, "email");
  }
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  db.prepare(`
    INSERT INTO member (email, display_name, password_hash, password_salt, rank, role, created_at)
    VALUES (?, ?, ?, ?, 'standard', 'member', ?)
  `).run(normalizedEmail, name, hash, salt, now);
}

export function authenticateMember(db: Database.Database, email: string, password: string): MemberRow {
  const normalizedEmail = normalizeEmail(email);
  if (!password.trim()) {
    throw new MemberError("パスワードを入力してください", 422, "password");
  }
  const member = db.prepare("SELECT * FROM member WHERE email = ?").get(normalizedEmail) as MemberRow | undefined;
  if (!member) {
    throw new MemberError("メールアドレスまたはパスワードが違います", 401, "password");
  }
  const hash = scryptSync(password, member.password_salt, 64);
  const expected = Buffer.from(member.password_hash, "hex");
  if (hash.length !== expected.length || !timingSafeEqual(hash, expected)) {
    throw new MemberError("メールアドレスまたはパスワードが違います", 401, "password");
  }
  return member;
}
