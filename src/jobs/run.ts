import process from "node:process";
import { loadConfig } from "../config.js";
import { initializeDatabase } from "../db/database.js";
import { releaseReservations } from "./reservations.js";
import { calculateSales } from "./sales.js";

function main(args: string[]): void {
  const [job, date] = args;
  if ((job !== "reservations" && job !== "sales") ||
      args.length > (job === "sales" ? 2 : 1)) {
    throw new Error("使用方法: reservations または sales [YYYY-MM-DD]");
  }

  const config = loadConfig();
  const { db } = initializeDatabase(config.dbPath);
  try {
    const now = Date.now();
    if (job === "reservations") {
      console.log(`仮押さえを解放しました: ${releaseReservations(db, now)}件`);
    } else {
      const sales = calculateSales(db, now, date);
      console.log(`日次売上を集計しました: ${sales.sales_date} ${sales.order_count}件 ${sales.total_yen}円`);
    }
  } finally {
    db.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error("バッチの実行に失敗しました", error);
  process.exitCode = 1;
}
