import { randomBytes, scryptSync } from "node:crypto";
import type Database from "better-sqlite3";

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

interface MemberSeed {
  id: number;
  email: string;
  displayName: string;
  rank: "standard" | "silver" | "gold";
  role: "member" | "admin";
  openingPoints: number;
}

function hashPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}

function previousJstNoon(now: number): number {
  const shifted = new Date(now + JST_OFFSET_MS);
  shifted.setUTCDate(shifted.getUTCDate() - 1);
  shifted.setUTCHours(12, 0, 0, 0);
  return shifted.getTime() - JST_OFFSET_MS;
}

export function seedDatabase(db: Database.Database, now: number, password: string): void {
  const members: MemberSeed[] = [
    { id: 1, email: "member-a@example.test", displayName: "佐藤 花子", rank: "standard", role: "member", openingPoints: 97 },
    { id: 2, email: "member-b@example.test", displayName: "鈴木 健", rank: "silver", role: "member", openingPoints: 200 },
    { id: 3, email: "member-c@example.test", displayName: "高橋 美咲", rank: "gold", role: "member", openingPoints: 291 },
    { id: 4, email: "admin@example.test", displayName: "山本 管理", rank: "standard", role: "admin", openingPoints: 0 },
  ];

  const insertMember = db.prepare(`
    INSERT INTO member (id, email, display_name, password_hash, password_salt, rank, role, created_at)
    VALUES (@id, @email, @displayName, @hash, @salt, @rank, @role, @createdAt)
  `);
  const insertPoint = db.prepare(`
    INSERT INTO point_ledger (id, member_id, order_id, kind, points, created_at)
    VALUES (@id, @memberId, @orderId, @kind, @points, @createdAt)
  `);

  for (const member of members) {
    const credentials = hashPassword(password);
    insertMember.run({
      id: member.id,
      email: member.email,
      displayName: member.displayName,
      hash: credentials.hash,
      salt: credentials.salt,
      rank: member.rank,
      role: member.role,
      createdAt: now,
    });
    if (member.openingPoints > 0) {
      insertPoint.run({
        id: member.id,
        memberId: member.id,
        orderId: null,
        kind: "opening",
        points: member.openingPoints,
        createdAt: now,
      });
    }
  }

  const insertProduct = db.prepare(`
    INSERT INTO product (id, name, description, regular_price_yen, sale_price_yen)
    VALUES (@id, @name, @description, @regularPrice, @salePrice)
  `);
  insertProduct.run({ id: 1, name: "コットンシャツ", description: "綿素材のシャツ。M・Lサイズ。", regularPrice: 1100, salePrice: 900 });
  insertProduct.run({ id: 2, name: "イージーパンツ", description: "ゆったりしたパンツ。M・Lサイズ。", regularPrice: 5200, salePrice: null });
  insertProduct.run({ id: 3, name: "ソックス", description: "綿素材のソックス。Mサイズ。", regularPrice: 330, salePrice: null });

  const skus = [
    { id: 1, productId: 1, color: "白", size: "M" },
    { id: 2, productId: 1, color: "白", size: "L" },
    { id: 3, productId: 1, color: "紺", size: "M" },
    { id: 4, productId: 1, color: "紺", size: "L" },
    { id: 5, productId: 2, color: "黒", size: "M" },
    { id: 6, productId: 2, color: "黒", size: "L" },
    { id: 7, productId: 3, color: "グレー", size: "M" },
  ];
  const insertSku = db.prepare("INSERT INTO sku (id, product_id, color, size) VALUES (@id, @productId, @color, @size)");
  const insertStock = db.prepare("INSERT INTO stock (sku_id, on_hand, reserved) VALUES (@skuId, 20, 0)");
  for (const sku of skus) {
    insertSku.run(sku);
    insertStock.run({ skuId: sku.id });
  }

  const insertCoupon = db.prepare(`
    INSERT INTO coupon (id, code, kind, value, max_uses, expires_at, created_at)
    VALUES (@id, @code, @kind, @value, 20, @expiresAt, @createdAt)
  `);
  insertCoupon.run({ id: 1, code: "WELCOME10", kind: "percentage", value: 10, expiresAt: now + 30 * DAY_MS, createdAt: now });
  insertCoupon.run({ id: 2, code: "SHOP500", kind: "fixed", value: 500, expiresAt: now + 30 * DAY_MS, createdAt: now });
  insertCoupon.run({ id: 3, code: "DELIVERY", kind: "shipping", value: 0, expiresAt: now + 30 * DAY_MS, createdAt: now });

  const orders = [
    { id: 1, memberId: 1, status: "paid", orderedAt: now - 10 * 60 * 1000, rank: "standard", shipping: 600, awarded: 3, total: 930 },
    { id: 2, memberId: 3, status: "shipped", orderedAt: previousJstNoon(now), rank: "gold", shipping: 0, awarded: 9, total: 330 },
  ] as const;
  const insertOrder = db.prepare(`
    INSERT INTO orders (
      id, member_id, status, ordered_at, cancelled_at, recipient_name, region, address,
      member_rank, price_source, discount_coupon_code, shipping_coupon_code,
      regular_total_yen, subtotal_hundredths, subtotal_yen, shipping_yen,
      points_used, points_awarded, total_yen, stock_committed
    ) VALUES (
      @id, @memberId, @status, @orderedAt, NULL, @recipientName, 'honshu', @address,
      @rank, 'catalog', NULL, NULL, 330, 33000, 330, @shipping,
      0, @awarded, @total, 1
    )
  `);
  const insertOrderItem = db.prepare(`
    INSERT INTO order_item (
      id, order_id, sku_id, product_name, color, size,
      regular_price_yen, sale_price_yen, quantity
    ) VALUES (@id, @orderId, 7, 'ソックス', 'グレー', 'M', 330, NULL, 1)
  `);
  const insertPayment = db.prepare(`
    INSERT INTO payment (id, order_id, amount_yen, result, requested_at, completed_at)
    VALUES (@id, @orderId, @amount, 'success', @requestedAt, @completedAt)
  `);

  for (const order of orders) {
    const recipientName = order.memberId === 1 ? "佐藤 花子" : "高橋 美咲";
    insertOrder.run({
      ...order,
      recipientName,
      address: order.memberId === 1 ? "東京都千代田区1-1" : "東京都渋谷区2-2",
    });
    insertOrderItem.run({ id: order.id, orderId: order.id });
    insertPayment.run({
      id: order.id,
      orderId: order.id,
      amount: order.total,
      requestedAt: order.orderedAt,
      completedAt: order.orderedAt,
    });
    insertPoint.run({
      id: members.length + order.id,
      memberId: order.memberId,
      orderId: order.id,
      kind: "earn",
      points: order.awarded,
      createdAt: order.orderedAt,
    });
  }
}
