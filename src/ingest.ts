import { PrismaClient, Prisma } from "@prisma/client";
import * as dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });

// ============================================================
// ingest.ts — Đẩy dữ liệu giao dịch tốc độ cao (OLTP Demo)
// ============================================================

const prisma = new PrismaClient();

// Cấu hình
const SYMBOLS = ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT", "XRP/USDT"];
const BASE_PRICES: Record<string, number> = {
  "BTC/USDT": 85000,
  "ETH/USDT": 3200,
  "SOL/USDT": 145,
  "BNB/USDT": 620,
  "XRP/USDT": 2.3,
};

const BATCH_SIZE = 50000; // Số record mỗi batch
const INTERVAL_MS = 10; // Mỗi giây 1 batch
const VOLATILITY = 0.002; // Biến động giá 0.2%

// Trạng thái giá hiện tại (Random Walk)
const currentPrices: Record<string, number> = { ...BASE_PRICES };

function generateTick(symbol: string): {
  symbol: string;
  price: Prisma.Decimal;
  volume: Prisma.Decimal;
  trade_time: Date;
} {
  // Random walk: giá biến động ngẫu nhiên
  const change = (Math.random() - 0.5) * 2 * VOLATILITY;
  currentPrices[symbol] *= 1 + change;

  // Volume ngẫu nhiên
  const baseVolume =
    symbol === "BTC/USDT"
      ? 0.01
      : symbol === "ETH/USDT"
        ? 0.1
        : symbol === "SOL/USDT"
          ? 1
          : 0.5;
  const volume = baseVolume + Math.random() * baseVolume * 10;

  // Jitter thời gian (± 500ms)
  const jitter = Math.floor(Math.random() * 1000) - 500;
  const tradeTime = new Date(Date.now() + jitter);

  return {
    symbol,
    price: new Prisma.Decimal(currentPrices[symbol].toFixed(8)),
    volume: new Prisma.Decimal(volume.toFixed(8)),
    trade_time: tradeTime,
  };
}

function generateBatch(size: number) {
  const ticks = [];
  for (let i = 0; i < size; i++) {
    const symbol = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
    ticks.push(generateTick(symbol));
  }
  return ticks;
}

// ---- Metrics ----
let totalInserted = 0;
let batchCount = 0;
const startTime = Date.now();

function printMetrics() {
  const elapsed = (Date.now() - startTime) / 1000;
  const rps = Math.round(totalInserted / elapsed);

  // Hiển thị giá hiện tại
  const priceStr = SYMBOLS.map(
    (s) => `${s.split("/")[0]}: $${currentPrices[s].toFixed(2)}`
  ).join(" | ");

  console.log(
    `📈 Batch #${batchCount} | ` +
    `Total: ${totalInserted.toLocaleString()} records | ` +
    `${rps} rec/s | ` +
    `Elapsed: ${elapsed.toFixed(1)}s`
  );
  console.log(`   💰 ${priceStr}`);
}

// ---- Main Loop ----
let running = true;

async function ingestLoop() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   📡 Data Ingestion — OLTP Demo             ║");
  console.log("╚══════════════════════════════════════════════╝\n");
  console.log(`⚙️  Config: ${BATCH_SIZE} records/batch, ${INTERVAL_MS}ms interval`);
  console.log(`📊 Symbols: ${SYMBOLS.join(", ")}\n`);
  console.log("Nhấn Ctrl+C để dừng.\n");

  while (running) {
    try {
      const batch = generateBatch(BATCH_SIZE);

      const t0 = performance.now();
      await prisma.trade_ticks.createMany({ data: batch });
      const latency = (performance.now() - t0).toFixed(1);

      batchCount++;
      totalInserted += BATCH_SIZE;

      if (batchCount % 5 === 0 || batchCount === 1) {
        printMetrics();
        console.log(`   ⚡ Batch latency: ${latency}ms\n`);
      }
    } catch (err) {
      console.error("❌ Insert error:", err);
      await new Promise((r) => setTimeout(r, 2000));
    }

    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
}

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\n\n🛑 Đang dừng ingestion...");
  running = false;
  const elapsed = (Date.now() - startTime) / 1000;
  console.log(`\n📊 Tổng kết:`);
  console.log(`   Records: ${totalInserted.toLocaleString()}`);
  console.log(`   Thời gian: ${elapsed.toFixed(1)}s`);
  console.log(`   Throughput: ${Math.round(totalInserted / elapsed)} rec/s`);
  await prisma.$disconnect();
  process.exit(0);
});

ingestLoop().catch(async (err) => {
  console.error("❌ Fatal error:", err);
  await prisma.$disconnect();
  process.exit(1);
});
