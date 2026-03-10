import * as mysql from "mysql2/promise";
import * as dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });

// ============================================================
// init-db.ts — Khởi tạo database crypto_demo và bật TiFlash
// ============================================================

const dbUrl = process.env.DATABASE_URL || "mysql://root:@127.0.0.1:4003/crypto_demo";
const parsedUrl = new URL(dbUrl);
const DB_HOST = parsedUrl.hostname;
const DB_PORT = Number(parsedUrl.port) || 3306;
const DB_USER = parsedUrl.username || "root";
const DB_NAME = parsedUrl.pathname.replace("/", "") || "crypto_demo";

const dbName = process.env.PROVIDER === "mysql" ? "MySQL" : "TiDB";

async function waitForTiDB(maxRetries = 30, delayMs = 2000): Promise<void> {
  console.log(`⏳ Đang chờ ${dbName} sẵn sàng...`);

  for (let i = 1; i <= maxRetries; i++) {
    try {
      const conn = await mysql.createConnection({
        host: DB_HOST,
        port: DB_PORT,
        user: DB_USER,
      });
      await conn.query("SELECT 1");
      await conn.end();
      console.log(`✅ ${dbName} đã sẵn sàng!`);
      return;
    } catch {
      console.log(`   Lần thử ${i}/${maxRetries}... ${dbName} chưa sẵn sàng.`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error(`❌ Không thể kết nối đến ${dbName} sau nhiều lần thử.`);
}

async function createDatabase(): Promise<void> {
  console.log(`\n📦 Tạo database "${DB_NAME}"...`);
  const conn = await mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS ${DB_NAME}`);
  await conn.end();
  console.log(`✅ Database "${DB_NAME}" đã sẵn sàng.`);
}

async function pushSchema(): Promise<void> {
  console.log(`\n📐 Đồng bộ Prisma schema vào ${dbName}...`);
  const { execSync } = await import("child_process");
  execSync("npx prisma db push --skip-generate", {
    stdio: "inherit",
    cwd: process.cwd(),
  });
  execSync("npx prisma generate", {
    stdio: "inherit",
    cwd: process.cwd(),
  });
  console.log("✅ Schema đã được đồng bộ.");
}

async function enableTiFlashReplica(): Promise<void> {
  console.log("\n🔥 Bật TiFlash replica cho bảng trade_ticks...");
  const conn = await mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    database: DB_NAME,
  });

  let success = false;
  const maxRetries = 30;
  
  for (let i = 1; i <= maxRetries; i++) {
    try {
      await conn.query("ALTER TABLE trade_ticks SET TIFLASH REPLICA 1");
      console.log("✅ TiFlash replica đã được bật!");
      console.log(
        "   Dữ liệu sẽ được tự động đồng bộ từ TiKV sang TiFlash."
      );
      success = true;
      break;
    } catch (err: any) {
      if (
        err.message?.includes("should be less than the total tiflash server count: 0") ||
        err.message?.includes("TiFlash server count: 0")
      ) {
        console.log(`   ⏳ Lần thử ${i}/${maxRetries}... TiFlash chưa kết nối tới cluster, đang chờ...`);
        await new Promise((r) => setTimeout(r, 2000));
      } else if (err.message?.includes("unsupported")) {
        console.log(
          "⚠️  TiFlash không được hỗ trợ hoặc cấu hình thiếu. Bỏ qua bước này."
        );
        success = true; // Not an error to crash on
        break;
      } else {
        throw err;
      }
    }
  }

  if (!success) {
    console.log("⚠️ Không thể bật TiFlash. Bạn chạy bằng tay sau nhé: ALTER TABLE trade_ticks SET TIFLASH REPLICA 1;");
  }

  await conn.end();
}

async function checkTiFlashStatus(): Promise<void> {
  console.log("\n📊 Kiểm tra trạng thái TiFlash...");
  const conn = await mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    database: DB_NAME,
  });

  try {
    const [rows] = await conn.query(
      `SELECT * FROM information_schema.tiflash_replica WHERE TABLE_SCHEMA = '${DB_NAME}'`
    );
    console.log("TiFlash replicas:", rows);
  } catch {
    console.log("⚠️  Không thể kiểm tra trạng thái TiFlash.");
  }

  await conn.end();
}

async function main() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log(`║   🚀 Init Database (${dbName})       ║`);
  console.log("╚══════════════════════════════════════════════╝\n");

  await waitForTiDB();
  await createDatabase();
  await pushSchema();
  // await enableTiFlashReplica();
  // await checkTiFlashStatus();

  console.log("\n🎉 Khởi tạo hoàn tất! Bạn có thể chạy:");
  console.log("   npm run ingest     — Đẩy dữ liệu giao dịch");
  console.log("   npm run analytics  — Chạy phân tích");
  console.log("   npm run start      — Menu chính");
}

main().catch((err) => {
  console.error("❌ Lỗi:", err);
  process.exit(1);
});
