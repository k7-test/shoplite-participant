import type Database from "better-sqlite3";
import { releaseReservations } from "./reservations.js";
import { calculateSales, japanDate } from "./sales.js";

export function startScheduler(db: Database.Database): NodeJS.Timeout {
  let successfulDate: string | undefined;

  function runSales(now: number): void {
    try {
      const today = japanDate(now);
      if (successfulDate !== today) {
        calculateSales(db, now);
        successfulDate = today;
      }
    } catch (error) {
      console.error("日次売上集計に失敗しました", error);
    }
  }

  runSales(Date.now());
  return setInterval(() => {
    const now = Date.now();
    try {
      releaseReservations(db, now);
    } catch (error) {
      console.error("仮押さえの解放に失敗しました", error);
    }
    runSales(now);
  }, 60 * 1000);
}
