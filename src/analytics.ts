import { PrismaClient } from "@prisma/client";
import * as dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });

// ============================================================
// analytics.ts — Chạy truy vấn phân tích OLAP trên TiDB
// ============================================================

const prisma = new PrismaClient();

async function printHeader() {
  console.log("╔══════════════════════════════════════════════╗");
  console.log("║   📊 Crypto Analytics — OLAP Queries        ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  // Đếm tổng số record
  const count = await prisma.trade_ticks.count();
  console.log(`📦 Tổng số records trong database: ${count.toLocaleString()}\n`);
  return count;
}

// ---- Query 1: Giá trung bình theo phút ----
async function avgPricePerMinute(symbol: string = "BTC/USDT") {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`📈 Query 1: Giá trung bình và volume theo phút — ${symbol}`);
  console.log(`   (1 giờ gần nhất)`);
  console.log(`${"═".repeat(60)}`);

  const sql = `
    SELECT 
      DATE_FORMAT(trade_time, '%Y-%m-%d %H:%i') AS minute_window,
      ROUND(AVG(price), 2) AS avg_price,
      ROUND(SUM(volume), 4) AS total_volume,
      COUNT(*) AS trade_count
    FROM trade_ticks
    WHERE symbol = '${symbol}' 
      AND trade_time >= NOW() - INTERVAL 1 HOUR
    GROUP BY minute_window
    ORDER BY minute_window DESC
    LIMIT 20
  `;

  const t0 = performance.now();
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  const latency = (performance.now() - t0).toFixed(1);

  console.log(`\n⏱️  Latency: ${latency}ms | Rows: ${rows.length}`);
  if (rows.length > 0) {
    console.table(
      rows.map((r) => ({
        Time: r.minute_window,
        "Avg Price": `$${r.avg_price}`,
        Volume: r.total_volume,
        Trades: Number(r.trade_count),
      }))
    );
  } else {
    console.log("   (Không có dữ liệu trong 1 giờ qua)");
  }
}

// ---- Query 2: Moving Average (MA5, MA20) ----
async function movingAverage(symbol: string = "BTC/USDT") {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`📉 Query 2: Moving Average (MA5, MA20) — ${symbol}`);
  console.log(`${"═".repeat(60)}`);

  const sql = `
    WITH minute_prices AS (
      SELECT 
        DATE_FORMAT(trade_time, '%Y-%m-%d %H:%i') AS ts,
        ROUND(AVG(price), 2) AS avg_price
      FROM trade_ticks
      WHERE symbol = '${symbol}'
        AND trade_time >= NOW() - INTERVAL 2 HOUR
      GROUP BY ts
      ORDER BY ts DESC
      LIMIT 30
    )
    SELECT 
      ts,
      avg_price,
      ROUND(AVG(avg_price) OVER (ORDER BY ts ROWS BETWEEN 4 PRECEDING AND CURRENT ROW), 2) AS ma5,
      ROUND(AVG(avg_price) OVER (ORDER BY ts ROWS BETWEEN 19 PRECEDING AND CURRENT ROW), 2) AS ma20
    FROM minute_prices
    ORDER BY ts DESC
    LIMIT 20
  `;

  const t0 = performance.now();
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  const latency = (performance.now() - t0).toFixed(1);

  console.log(`\n⏱️  Latency: ${latency}ms | Rows: ${rows.length}`);
  if (rows.length > 0) {
    console.table(
      rows.map((r) => ({
        Time: r.ts,
        Price: `$${r.avg_price}`,
        MA5: `$${r.ma5}`,
        MA20: `$${r.ma20}`,
      }))
    );
  } else {
    console.log("   (Không có đủ dữ liệu)");
  }
}

// ---- Query 3: Volume Analysis theo Symbol ----
async function volumeAnalysis() {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`📊 Query 3: Phân tích khối lượng giao dịch theo Symbol`);
  console.log(`   (Toàn bộ dữ liệu)`);
  console.log(`${"═".repeat(60)}`);

  const sql = `
    SELECT 
      symbol,
      COUNT(*) AS total_trades,
      ROUND(SUM(volume), 4) AS total_volume,
      ROUND(AVG(price), 2) AS avg_price,
      ROUND(MIN(price), 2) AS min_price,
      ROUND(MAX(price), 2) AS max_price,
      ROUND(MAX(price) - MIN(price), 2) AS price_range,
      ROUND((MAX(price) - MIN(price)) / AVG(price) * 100, 2) AS volatility_pct
    FROM trade_ticks
    GROUP BY symbol
    ORDER BY total_trades DESC
  `;

  const t0 = performance.now();
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  const latency = (performance.now() - t0).toFixed(1);

  console.log(`\n⏱️  Latency: ${latency}ms`);
  console.table(
    rows.map((r) => ({
      Symbol: r.symbol,
      Trades: Number(r.total_trades).toLocaleString(),
      "Avg Price": `$${r.avg_price}`,
      Min: `$${r.min_price}`,
      Max: `$${r.max_price}`,
      "Volatility %": `${r.volatility_pct}%`,
    }))
  );
}

// ---- Query 4: Top trades gần đây ----
async function recentTrades() {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`🕐 Query 4: 20 giao dịch gần nhất`);
  console.log(`${"═".repeat(60)}`);

  const t0 = performance.now();
  const trades = await prisma.trade_ticks.findMany({
    orderBy: { trade_time: "desc" },
    take: 20,
  });
  const latency = (performance.now() - t0).toFixed(1);

  console.log(`\n⏱️  Latency: ${latency}ms`);
  console.table(
    trades.map((t) => ({
      ID: Number(t.id),
      Symbol: t.symbol,
      Price: `$${t.price}`,
      Volume: t.volume.toString(),
      Time: t.trade_time.toISOString(),
    }))
  );
}

// ---- Query 5: Giá theo giờ (24h) ----
async function hourlyPrices(symbol: string = "BTC/USDT") {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`🕐 Query 5: Giá trung bình theo giờ — ${symbol}`);
  console.log(`${"═".repeat(60)}`);

  const sql = `
    SELECT 
      DATE_FORMAT(trade_time, '%Y-%m-%d %H:00') AS hour_window,
      ROUND(AVG(price), 2) AS avg_price,
      ROUND(MIN(price), 2) AS low,
      ROUND(MAX(price), 2) AS high,
      ROUND(SUM(volume), 4) AS volume,
      COUNT(*) AS trades
    FROM trade_ticks
    WHERE symbol = '${symbol}'
    GROUP BY hour_window
    ORDER BY hour_window DESC
    LIMIT 24
  `;

  const t0 = performance.now();
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  const latency = (performance.now() - t0).toFixed(1);

  console.log(`\n⏱️  Latency: ${latency}ms | Rows: ${rows.length}`);
  if (rows.length > 0) {
    console.table(
      rows.map((r) => ({
        Hour: r.hour_window,
        Avg: `$${r.avg_price}`,
        Low: `$${r.low}`,
        High: `$${r.high}`,
        Volume: r.volume,
        Trades: Number(r.trades).toLocaleString(),
      }))
    );
  }
}

// ---- Main ----
async function main() {
  const count = await printHeader();

  if (count === 0) {
    console.log("⚠️  Database trống! Chạy 'npm run ingest' trước để đẩy dữ liệu.\n");
    await prisma.$disconnect();
    return;
  }

  await recentTrades();
  await avgPricePerMinute("BTC/USDT");
  await movingAverage("BTC/USDT");
  await volumeAnalysis();
  await hourlyPrices("BTC/USDT");

  console.log(`\n${"═".repeat(60)}`);
  console.log("✅ Hoàn tất tất cả các truy vấn phân tích!");
  console.log(`${"═".repeat(60)}\n`);

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("❌ Error:", err);
  await prisma.$disconnect();
  process.exit(1);
});
