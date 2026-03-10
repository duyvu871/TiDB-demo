import { PrismaClient } from "@prisma/client";
import * as dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });

// ============================================================
// htap-compare.ts — So sánh TiKV vs TiFlash (HTAP Demo)
// ============================================================
//
// Đây là phần QUAN TRỌNG NHẤT của demo:
// Cùng 1 câu SQL, ép chạy trên TiKV (row store) vs TiFlash 
// (columnar store) để thấy sự khác biệt performance.
// ============================================================

const prisma = new PrismaClient();

interface BenchmarkResult {
  engine: string;
  query: string;
  latencyMs: number;
  rowCount: number;
  rows: any[];
}

async function runQuery(
  label: string,
  sql: string
): Promise<BenchmarkResult> {
  const t0 = performance.now();
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  const latency = performance.now() - t0;

  return {
    engine: label,
    query: sql.trim().substring(0, 80) + "...",
    latencyMs: Math.round(latency * 10) / 10,
    rowCount: rows.length,
    rows: sanitize(rows), // Sanitization func to format Decimal/BigInt
  };
}

function sanitize(data: any[]) {
  return data.map(row => {
    const newRow: any = {};
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === "bigint") {
        newRow[key] = value.toString();
      } else if (value && typeof value === "object" && value.constructor.name === "Decimal") {
        newRow[key] = (value as any).toNumber().toFixed(2);
      } else if (typeof value === "number") {
        newRow[key] = value.toFixed(2);
      } else if (value instanceof Date) {
        newRow[key] = value.toISOString().replace("T", " ").substring(0, 19);
      } else {
        newRow[key] = value;
      }
    }
    return newRow;
  });
}

// ---- Benchmark Queries ----

async function benchmarkAvgPrice() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`🏁 Benchmark 1: AVG(price) + SUM(volume) GROUP BY phút`);
  console.log(`   Query: Giá TB và tổng volume mỗi phút cho BTC/USDT (1 giờ)`);
  console.log(`${"═".repeat(70)}`);

  const baseQuery = `
    SELECT 
      DATE_FORMAT(trade_time, "%Y-%m-%d %H:%i") AS minute_window,
      AVG(price) AS avg_price,
      SUM(volume) AS total_volume,
      COUNT(*) AS trade_count
    FROM trade_ticks
    WHERE symbol = "BTC/USDT"
    GROUP BY minute_window
    ORDER BY minute_window DESC
  `;

  // Ép TiKV (Nếu là TiDB)
  const isMysql = process.env.PROVIDER === "mysql";
  const hint = isMysql ? "" : "/*+ READ_FROM_STORAGE(TIKV[trade_ticks]) */";

  const tikvResult = await runQuery(
    isMysql ? "MySQL (InnoDB)" : "TiKV (Row Store)",
    `SELECT ${hint}
      DATE_FORMAT(trade_time, "%Y-%m-%d %H:%i") AS minute_window,
      AVG(price) AS avg_price,
      SUM(volume) AS total_volume,
      COUNT(*) AS trade_count
    FROM trade_ticks
    WHERE symbol = "BTC/USDT"
    GROUP BY minute_window
    ORDER BY minute_window DESC`
  );

  // Auto (TiDB tự chọn)
  const autoResult = await runQuery(
    isMysql ? "MySQL (Default)" : "Auto (TiDB chọn)",
    baseQuery
  );

  printComparison([tikvResult, autoResult]);
  console.log("   ➤ Sample Data (Top 5 rows):");
  console.table(autoResult.rows.slice(0, 5));
}

async function benchmarkFullScan() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`🏁 Benchmark 2: Full Table Scan — COUNT & thống kê toàn bộ`);
  console.log(`${"═".repeat(70)}`);

  const isMysql = process.env.PROVIDER === "mysql";
  const hint = isMysql ? "" : "/*+ READ_FROM_STORAGE(TIKV[trade_ticks]) */";

  const tikvResult = await runQuery(
    isMysql ? "MySQL (InnoDB)" : "TiKV (Row Store)",
    `SELECT ${hint}
      symbol,
      COUNT(*) AS total,
      AVG(price) AS avg_price,
      MIN(price) AS min_price,
      MAX(price) AS max_price,
      SUM(volume) AS total_volume
    FROM trade_ticks
    GROUP BY symbol
    ORDER BY symbol`
  );

  const autoResult = await runQuery(
    isMysql ? "MySQL (Default)" : "Auto (TiDB chọn)",
    `SELECT 
      symbol,
      COUNT(*) AS total,
      AVG(price) AS avg_price,
      MIN(price) AS min_price,
      MAX(price) AS max_price,
      SUM(volume) AS total_volume
    FROM trade_ticks
    GROUP BY symbol
    ORDER BY symbol`
  );

  printComparison([tikvResult, autoResult]);
  console.log("   ➤ Dữ liệu được Group theo Symbol:");
  console.table(autoResult.rows);
}

async function benchmarkWindowFunction() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`🏁 Benchmark 3: Window Function — Moving Average`);
  console.log(`${"═".repeat(70)}`);

  const windowQuery = (hint: string) => `
    SELECT ${hint} ts, avg_price,
      AVG(avg_price) OVER (ORDER BY ts ROWS BETWEEN 4 PRECEDING AND CURRENT ROW) AS ma5,
      AVG(avg_price) OVER (ORDER BY ts ROWS BETWEEN 19 PRECEDING AND CURRENT ROW) AS ma20
    FROM (
      SELECT 
        DATE_FORMAT(trade_time, "%Y-%m-%d %H:%i") AS ts,
        AVG(price) AS avg_price
      FROM trade_ticks
      WHERE symbol = "BTC/USDT"
      GROUP BY ts
      ORDER BY ts DESC
      LIMIT 100
    ) sub
    ORDER BY ts DESC
  `;

  const isMysql = process.env.PROVIDER === "mysql";
  const hint = isMysql ? "" : "/*+ READ_FROM_STORAGE(TIKV[trade_ticks]) */";

  const tikvResult = await runQuery(
    isMysql ? "MySQL (InnoDB)" : "TiKV (Row Store)",
    windowQuery(hint)
  );

  const autoResult = await runQuery(
    isMysql ? "MySQL (Default)" : "Auto (TiDB chọn)",
    windowQuery("")
  );

  printComparison([tikvResult, autoResult]);
  console.log("   ➤ Sample Data (Top 5 rows):");
  console.table(autoResult.rows.slice(0, 5));
}

function printComparison(results: BenchmarkResult[]) {
  console.log("\n┌─────────────────────┬──────────────┬──────────┐");
  console.log("│ Engine              │ Latency (ms) │ Rows     │");
  console.log("├─────────────────────┼──────────────┼──────────┤");

  for (const r of results) {
    const engine = r.engine.padEnd(19);
    const latency = r.latencyMs.toString().padStart(12);
    const rows = r.rowCount.toString().padStart(8);
    console.log(`│ ${engine} │ ${latency} │ ${rows} │`);
  }

  console.log("└─────────────────────┴──────────────┴──────────┘");
}

// ---- EXPLAIN Queries ----
async function showExplain() {
  console.log(`\n${"═".repeat(70)}`);
  console.log(`🔍 EXPLAIN: Xem TiDB chọn engine nào`);
  console.log(`${"═".repeat(70)}`);

  const sql = `
    EXPLAIN ANALYZE
    SELECT 
      DATE_FORMAT(trade_time, "%Y-%m-%d %H:%i") AS minute_window,
      AVG(price) AS avg_price,
      SUM(volume) AS total_volume
    FROM trade_ticks
    WHERE symbol = "BTC/USDT"
    GROUP BY minute_window
    ORDER BY minute_window DESC
  `;

  console.log("\nEXPLAIN ANALYZE cho query trên toàn bộ dữ liệu:\n");
  const rows: any[] = await prisma.$queryRawUnsafe(sql);
  for (const row of rows) {
    console.log(
      `  ${row.id || ""} | ${row.task || ""} | ${row.estRows || ""} | ${row.actRows || ""} | ` +
        `${row.execution_info?.substring(0, 100) || ""}`
    );
  }
}

// ---- Main ----
async function main() {
  const dbName = process.env.PROVIDER === "mysql" ? "MySQL" : "TiDB";
  console.log("╔══════════════════════════════════════════════════════════════════════╗");
  console.log(`║   ⚡ HTAP Comparison — ${dbName} Only (Testing)                         ║`);
  console.log("╚══════════════════════════════════════════════════════════════════════╝\n");

  const count = await prisma.trade_ticks.count();
  console.log(`Box Tổng số records: ${count.toLocaleString()}\n`);

  if (count === 0) {
    console.log("⚠️  Database trống! Chạy \"npm run ingest\" trước.\n");
    await prisma.$disconnect();
    return;
  }

  const autoLabel = dbName === "MySQL" ? "Default" : "Auto";
  console.log(`🔄 Bắt đầu benchmark (${dbName} vs ${autoLabel})...\n`);

  await benchmarkAvgPrice();
  await benchmarkFullScan();
  await benchmarkWindowFunction();
  if (dbName === "TiDB") {
    await showExplain();
  }

  console.log(`\n${"═".repeat(70)}`);
  console.log("✅ Benchmark hoàn tất!");
  console.log(`${"═".repeat(70)}`);
  console.log("\n💡 Tips:");
  console.log("   - TiKV tối ưu cho point lookup & range scan nhỏ (OLTP).");
  console.log("   - Trong thực tế, TiDB tự chọn engine tối ưu (Auto mode).\n");

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("❌ Error:", err);
  await prisma.$disconnect();
  process.exit(1);
});
