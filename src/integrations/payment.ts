import type { PaymentMode } from "../config.js";

export class PaymentTimeoutError extends Error {
  constructor() {
    super("決済がタイムアウトしました");
    this.name = "PaymentTimeoutError";
  }
}

export function processPayment(
  orderId: number,
  amountYen: number,
  mode: PaymentMode,
): "success" | "failure" {
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    throw new Error("注文番号が不正です");
  }
  if (!Number.isSafeInteger(amountYen) || amountYen < 0) {
    throw new Error("決済金額が不正です");
  }
  if (mode === "timeout") {
    throw new PaymentTimeoutError();
  }
  if (mode !== "success" && mode !== "failure") {
    throw new Error("決済モードが不正です");
  }
  return mode;
}
