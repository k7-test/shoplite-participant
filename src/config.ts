import process from "node:process";

export type PaymentMode = "success" | "failure" | "timeout";

export interface Config {
  port: number;
  dbPath: string;
  paymentMode: PaymentMode;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const portValue = env.PORT ?? "3000";
  const port = Number(portValue);
  if (!/^[0-9]+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT は 1 から 65535 までの整数で指定してください");
  }

  const dbPath = env.SHOPLITE_DB_PATH ?? "var/shoplite.sqlite";
  if (dbPath.trim() === "" || dbPath.includes("\0")) {
    throw new Error("SHOPLITE_DB_PATH には有効なファイルパスを指定してください");
  }

  const paymentMode = env.PAYMENT_MODE ?? "success";
  if (paymentMode !== "success" && paymentMode !== "failure" && paymentMode !== "timeout") {
    throw new Error("PAYMENT_MODE は success、failure、timeout のいずれかを指定してください");
  }

  return { port, dbPath, paymentMode };
}
