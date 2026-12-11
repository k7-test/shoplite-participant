import type Database from "better-sqlite3";

export class PointsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PointsError";
  }
}

export function getPointBalance(db: Database.Database, memberId: number): number {
  const row = db.prepare("SELECT SUM(points) AS balance FROM point_ledger WHERE member_id = ?")
    .get(memberId) as { balance: number | null };
  return row.balance === null ? 0 : row.balance;
}

export function validatePoints(pointsUsed: number, balance: number, subtotalYen: number): void {
  if (
    !Number.isSafeInteger(pointsUsed) || pointsUsed < 0 ||
    !Number.isSafeInteger(balance) || !Number.isSafeInteger(subtotalYen) ||
    subtotalYen < 0 || pointsUsed > Math.min(Math.max(balance, 0), subtotalYen)
  ) {
    throw new PointsError("利用ポイントが残高または商品額を超えているか、不正な値です");
  }
}

export function recordOrderPoints(
  db: Database.Database,
  memberId: number,
  orderId: number,
  pointsUsed: number,
  pointsAwarded: number,
  now: number,
): void {
  if (
    !Number.isSafeInteger(pointsUsed) || pointsUsed < 0 ||
    !Number.isSafeInteger(pointsAwarded) || pointsAwarded < 0
  ) {
    throw new PointsError("ポイントの値が不正です");
  }
  const insert = db.prepare(`
    INSERT INTO point_ledger (member_id, order_id, kind, points, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  if (pointsUsed > 0) {
    insert.run(memberId, orderId, "spend", -pointsUsed, now);
  }
  if (pointsAwarded > 0) {
    insert.run(memberId, orderId, "earn", pointsAwarded, now);
  }
}

export function reverseOrderPoints(db: Database.Database, memberId: number, orderId: number, now: number): void {
  const rows = db.prepare(`
    SELECT kind, points FROM point_ledger
    WHERE member_id = ? AND order_id = ? AND kind IN ('spend', 'earn')
  `).all(memberId, orderId) as { kind: "spend" | "earn"; points: number }[];
  const insert = db.prepare(`
    INSERT INTO point_ledger (member_id, order_id, kind, points, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    insert.run(memberId, orderId, row.kind === "spend" ? "cancel_spend" : "cancel_earn", -row.points, now);
  }
}
