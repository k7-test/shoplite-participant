import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { expect, onTestFinished, test } from "vitest";
import { createApp } from "../src/app.js";
import { initializeDatabase } from "../src/db/database.js";
import { getPointBalance } from "../src/services/points.js";

async function startShop() {
  const demoPassword = randomUUID();
  const config = { port: 0, dbPath: ":memory:", paymentMode: "success" } as const;
  const { db } = initializeDatabase(config.dbPath, Date.now(), demoPassword);
  let server: Server | undefined;
  onTestFinished(async () => {
    const runningServer = server;
    try {
      if (runningServer?.listening) {
        await new Promise<void>((resolve, reject) => {
          runningServer.close((error) => error ? reject(error) : resolve());
          runningServer.closeAllConnections();
        });
      }
    } finally {
      db.close();
    }
  });

  server = createApp(config, db, demoPassword).listen(config.port, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string", "テスト用サーバーのポートを取得できません");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let cookie = "";

  async function request(path: string, form?: Record<string, string>) {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    const response = await fetch(baseUrl + path, {
      method: form ? "POST" : "GET",
      headers,
      body: form ? new URLSearchParams(form) : undefined,
      redirect: "manual",
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";", 1)[0];
    return {
      status: response.status,
      location: response.headers.get("location"),
      body: await response.text(),
    };
  }

  return { baseUrl, db, demoPassword, request };
}

test("会員登録してログインするとカートを開ける", async () => {
  const { db, request } = await startShop();
  const email = "new-member@example.test";
  const displayName = "新規会員";
  const password = randomUUID();

  const registration = await request("/members", { email, displayName, password });
  expect(registration.status).toBe(303);
  const login = await request("/login", { email, password });
  expect(login.status).toBe(303);

  const cart = await request("/cart");
  expect(cart.status).toBe(200);
  expect(cart.body).toContain(`${displayName} さん`);

  const member = db.prepare<[string], { id: number; rank: string }>(
    "SELECT id, rank FROM member WHERE email = ?",
  ).get(email);
  assert.ok(member, "登録した会員が見つかりません");
  expect(member.rank).toBe("standard");
  expect(getPointBalance(db, member.id)).toBe(0);
});

test("商品一覧と詳細に初期商品が表示される", async () => {
  const { request } = await startShop();

  const products = await request("/");
  expect(products.status).toBe(200);
  expect(products.body).toContain("コットンシャツ");
  expect(products.body).toContain("イージーパンツ");
  expect(products.body).toContain("ソックス");
  expect(products.body).toContain('href="/products/1"');
  expect(products.body).toMatch(/セール価格\s*<strong>900円<\/strong>/);

  const detail = await request("/products/1");
  expect(detail.status).toBe(200);
  expect(detail.body).toContain("コットンシャツ");
  expect(detail.body).toMatch(/セール価格\s*<strong>900円<\/strong>/);
  expect(detail.body).toContain("白 / M");
  expect(detail.body).toContain("紺 / L");
});

test("商品一覧の初期3商品に対応する同梱画像を表示する", async () => {
  const { baseUrl, request } = await startShop();
  const products = await request("/");
  const photos = Array.from(products.body.matchAll(
    /<a class="catalog-card__link" href="\/products\/(\d+)">\s*<div[^>]*>\s*<img src="([^"]+)"/g,
  ), ([, id, path]) => [id, path]);
  expect(photos).toEqual([
    ["1", "/images/products/cotton-shirt.jpg"],
    ["2", "/images/products/easy-pants.jpg"],
    ["3", "/images/products/socks.jpg"],
  ]);

  for (const [, imagePath] of photos) {
    const image = await fetch(baseUrl + imagePath);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await image.arrayBuffer()).slice(0, 3)).toEqual(Uint8Array.of(0xff, 0xd8, 0xff));
  }
});

test("商品詳細とカートにも商品画像を表示する", async () => {
  const { demoPassword, request } = await startShop();

  const detail = await request("/products/2");
  expect(detail.body).toMatch(/<div class="detail-art product-art--photo">\s*<img src="\/images\/products\/easy-pants\.jpg"/);

  await request("/login", { email: "member-b@example.test", password: demoPassword });
  await request("/cart/items", { skuId: "7", quantity: "1" });
  const cart = await request("/cart");
  expect(cart.body).toMatch(/<div class="cart-item__art product-art--photo">\s*<img src="\/images\/products\/socks\.jpg"/);
});

test("画像のない商品は布地の模様と頭文字で表示する", async () => {
  const { db, request } = await startShop();
  db.prepare("INSERT INTO product (id, name, description, regular_price_yen) VALUES (4, 'リネンハット', '', 2000)").run();

  const products = await request("/");
  expect(products.body).toMatch(/href="\/products\/4">\s*<div class="catalog-card__art" aria-hidden="true"><span>リ<\/span><\/div>/);
  const detail = await request("/products/4");
  expect(detail.body).toContain('<div class="detail-art" aria-hidden="true"><span>リ</span></div>');
  expect(detail.body).not.toContain("<img");
});

test("通常購入した商品と配送先が注文履歴に表示される", async () => {
  const { demoPassword, request } = await startShop();
  const login = await request("/login", { email: "member-b@example.test", password: demoPassword });
  expect(login.status).toBe(303);
  const added = await request("/cart/items", { skuId: "7", quantity: "1" });
  expect(added.status).toBe(303);

  const form = {
    recipientName: "テスト配送先",
    region: "honshu",
    address: "テスト市1-1",
    couponCodes: "",
    pointsUsed: "0",
  };
  const itemName = "ソックス（グレー / M）";
  const confirmation = await request("/checkout", form);
  expect(confirmation.status).toBe(200);
  expect(confirmation.body).toContain(itemName);
  expect(confirmation.body).toContain("1点、");
  expect(confirmation.body).toContain(form.recipientName);
  expect(confirmation.body).toContain(`本州 ${form.address}`);
  const orderForm = confirmation.body.match(
    /<form\b(?=[^>]*\smethod\s*=\s*(["'])post\1)(?=[^>]*\saction\s*=\s*(["'])\/orders\2)[^>]*>[\s\S]*?<\/form\s*>/i,
  )?.[0];
  assert.ok(orderForm, "注文確認画面に注文確定フォームがありません");
  const quoteInput = /<input\b[^>]*\sname\s*=\s*(["'])quoteId\1[^>]*>/i.exec(orderForm)?.[0];
  const quoteId = quoteInput?.match(/\svalue\s*=\s*(["'])(.*?)\1/i)?.[2];
  assert.ok(quoteId, "注文確定フォームに注文確定用の値がありません");

  const order = await request("/orders", { quoteId });
  expect(order.status).toBe(303);
  expect(order.location).toBe("/orders");

  const history = await request("/orders");
  expect(history.status).toBe(200);
  expect(history.body).toContain("状態：支払済");
  expect(history.body).toContain(itemName);
  expect(history.body).toContain("1点、");
  expect(history.body).toContain(`配送先：${form.recipientName}、本州 ${form.address}`);
});
