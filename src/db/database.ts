import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { seedDatabase } from "./seed.js";

const TABLE_NAMES = [
  "member",
  "product",
  "sku",
  "stock",
  "cart_item",
  "orders",
  "order_item",
  "payment",
  "coupon",
  "coupon_usage",
  "point_ledger",
  "daily_sales",
] as const;

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));

function demoPasswordPath(dbPath: string): string {
  return `${path.resolve(dbPath)}.demo-password.txt`;
}

export interface InitializedDatabase {
  db: Database.Database;
  demoPassword: string | null;
}

function readDemoPassword(filePath: string): string | null {
  try {
    const password = readFileSync(filePath, "utf8").trimEnd();
    if (password.length === 0) {
      console.warn(`デモ用パスワードを読み込めません: ${filePath}`);
      return null;
    }
    return password;
  } catch (error) {
    console.warn(`デモ用パスワードを読み込めません: ${filePath}`, error);
    return null;
  }
}

export function initializeDatabase(
  dbPath: string,
  now = Date.now(),
  initialPassword?: string,
): InitializedDatabase {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new Database(dbPath);

  try {
    db.pragma("foreign_keys = ON");
    const existingTables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all()
      .map(String);

    if (existingTables.length === 0) {
      const demoPassword = initialPassword ?? randomBytes(18).toString("base64url");
      const schema = readFileSync(schemaPath, "utf8");
      const initialize = db.transaction(() => {
        db.exec(schema);
        seedDatabase(db, now, demoPassword);
      });
      initialize();

      if (initialPassword !== undefined || dbPath === ":memory:") {
        return { db, demoPassword };
      }

      const passwordPath = demoPasswordPath(dbPath);
      try {
        writeFileSync(passwordPath, demoPassword, { encoding: "utf8", mode: 0o600 });
      } catch (error) {
        console.warn(`デモ用パスワードを保存できません: ${passwordPath}`, error);
      }
      return { db, demoPassword };
    }

    const tableNames = new Set(existingTables);
    const missingTables = TABLE_NAMES.filter((table) => !tableNames.has(table));
    if (missingTables.length > 0) {
      throw new Error(`データベースのテーブルが不足しています: ${missingTables.join(", ")}`);
    }

    const passwordPath = demoPasswordPath(dbPath);
    return { db, demoPassword: readDemoPassword(passwordPath) };
  } catch (error) {
    db.close();
    throw error;
  }
}
