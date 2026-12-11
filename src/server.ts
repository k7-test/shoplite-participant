import process from "node:process";
import type { Server } from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { initializeDatabase } from "./db/database.js";
import { startScheduler } from "./jobs/scheduler.js";

function closeServer(server: Server, closeDatabase: () => void): void {
  server.close((error) => {
    if (error) {
      console.error("HTTP サーバーを停止できませんでした", error);
      process.exitCode = 1;
    }
    closeDatabase();
  });
}

function main(): void {
  const config = loadConfig();
  const { db, demoPassword } = initializeDatabase(config.dbPath);
  const app = createApp(config, db, demoPassword);
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`ShopLite を起動しました: http://0.0.0.0:${config.port}`);
    if (!stopping && server.listening) {
      timer = startScheduler(db);
    }
  });

  server.on("error", (error: Error) => {
    console.error("HTTP サーバーの起動に失敗しました", error);
    process.exitCode = 1;
    if (stopping) {
      return;
    }
    stopping = true;
    clearInterval(timer);
    if (server.listening) {
      closeServer(server, () => db.close());
    } else {
      db.close();
    }
  });

  const stop = (): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    clearInterval(timer);
    closeServer(server, () => db.close());
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main();
