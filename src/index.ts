import { Command } from "commander";
import { execSync } from "child_process";
import * as dotenv from "dotenv";

// Cấp quyền load file .env được chỉ định qua tham số --env
const envArgIndex = process.argv.findIndex((arg) => arg === "-e" || arg === "--env");
const envFile = envArgIndex !== -1 ? process.argv[envArgIndex + 1] : ".env";
dotenv.config({ path: envFile });

// ============================================================
// index.ts — CLI sử dụng Commander
// ============================================================

const program = new Command();

program
  .name("crypto-demo")
  .description("TiDB Crypto Analytics HTAP Demo CLI")
  .version("1.0.0")
  .option("-e, --env <path>", "File .env cần load (mặc định: .env)", ".env");

const PROVIDER = process.env.PROVIDER || "tidb";

function runScript(script: string, args: string[] = []) {
  try {
    const argStr = args.join(" ");
    execSync(`npx tsx src/${script} ${argStr}`, {
      stdio: "inherit",
      cwd: process.cwd(),
      env: { ...process.env, ENV_FILE: envFile },
    });
  } catch {
    // Script exited or error
  }
}

program
  .command("init")
  .description("Khởi tạo Database (Tạo DB + TiFlash - nếu có)")
  .action(() => {
    console.log(`\n🗄️  Khởi tạo Database (${PROVIDER.toUpperCase()})...`);
    runScript("init-db.ts");
  });

program
  .command("ingest")
  .description("Đẩy dữ liệu giao dịch giả lập vào TiKV")
  .option("-b, --batch <size>", "Số lượng record mỗi batch", "500")
  .option("-i, --interval <ms>", "Khoảng cách giữa các batch (ms)", "1000")
  .action((options: { batch: string; interval: string }) => {
    console.log(`\n📡 Bắt đầu đẩy dữ liệu vào ${PROVIDER.toUpperCase()} (Batch: ${options.batch}, Interval: ${options.interval}ms)...`);
    console.log("   (Nhấn Ctrl+C để dừng)");
    runScript("ingest.ts");
  });

program
  .command("analytics")
  .description("Chạy các truy vấn phân tích (OLAP)")
  .option("-s, --symbol <type>", "Symbol để phân tích", "BTC/USDT")
  .action((options: { symbol: string }) => {
    console.log(`\n📊 Chạy truy vấn phân tích cho ${options.symbol} trên ${PROVIDER.toUpperCase()}...\n`);
    runScript("analytics.ts");
  });

program
  .command("compare")
  .description("So sánh hiệu năng TiKV (Row) vs TiFlash (Columnar)")
  .action(() => {
    console.log("\n⚡ So sánh hiệu năng TiKV vs TiFlash...\n");
    runScript("htap-compare.ts");
  });

program
  .command("studio")
  .description("Mở Prisma Studio để xem dữ liệu")
  .action(() => {
    console.log("\n🌐 Mở Prisma Studio...");
    try {
      execSync("npx prisma studio", { stdio: "inherit" });
    } catch {}
  });

// Nếu không có tham số, hiển thị help
if (!process.argv.slice(2).length) {
  program.outputHelp();
} else {
  program.parse(process.argv);
}
