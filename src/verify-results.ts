import { PrismaClient } from "@prisma/client";
import * as dotenv from "dotenv";

dotenv.config({ path: ".env" });

const tidb = new PrismaClient({
  datasources: { db: { url: "mysql://root:@127.0.0.1:4003/crypto_demo" } },
});

const mysql = new PrismaClient({
  datasources: { db: { url: "mysql://root:@127.0.0.1:3307/crypto_demo" } },
});

async function verifyQuery(name: string, sql: string) {
  console.log(`\n======================================================`);
  console.log(`🔍 Đang kiểm tra: ${name}`);
  console.log(`======================================================`);
  
  const tidbRes: any[] = await tidb.$queryRawUnsafe(sql);
  const mysqlRes: any[] = await mysql.$queryRawUnsafe(sql);

  // Hàm chuyển đổi kết quả để so sánh (đặc biệt là Decimal, BigInt)
  const sanitize = (data: any[]) => {
    return data.map(row => {
      const newRow: any = {};
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === "bigint") {
          newRow[key] = value.toString();
        } else if (value && typeof value === "object" && value.constructor.name === "Decimal") {
          newRow[key] = (value as any).toNumber();
        } else if (value instanceof Date) {
            newRow[key] = value.toISOString();
        } else {
          newRow[key] = value;
        }
      }
      return newRow;
    });
  };

  const cleanTidb = sanitize(tidbRes);
  const cleanMysql = sanitize(mysqlRes);

  const jsonTidb = JSON.stringify(cleanTidb);
  const jsonMysql = JSON.stringify(cleanMysql);

  if (jsonTidb === jsonMysql) {
    console.log(`\n✅ Kết quả TRÙNG KHỚP HOÀN TOÀN 100%!`);
    console.log(`(TiDB trả về ${tidbRes.length} dòng, MySQL trả về ${mysqlRes.length} dòng)`);
    console.table(cleanTidb);
  } else {
    console.log(`\n❌ KẾT QUẢ KHÁC NHAU!`);
    console.log("TiDB Response:", cleanTidb);
    console.log("MySQL Response:", cleanMysql);
  }
}

async function main() {
  console.log("Đang bắt đầu đối chiếu dữ liệu giữa TiDB và MySQL...");
  
  const countTidb = await tidb.$queryRawUnsafe(`SELECT COUNT(*) as count FROM trade_ticks;`);
  const countMysql = await mysql.$queryRawUnsafe(`SELECT COUNT(*) as count FROM trade_ticks;`);
  
  console.log(`\nSố bản ghi hiện tại:`);
  console.log(`TiDB: ${Number((countTidb as any)[0].count).toLocaleString()} rows`);
  console.log(`MySQL: ${Number((countMysql as any)[0].count).toLocaleString()} rows`);

  await verifyQuery(
    "Query 1: AVG(price) + SUM(volume) GROUP BY phút cho BTC/USDT",
    `SELECT 
      DATE_FORMAT(trade_time, "%Y-%m-%d %H:%i") AS minute_window,
      ROUND(AVG(price), 2) AS avg_price,
      ROUND(SUM(volume), 2) AS total_volume,
      COUNT(*) AS trade_count
    FROM trade_ticks
    WHERE symbol = "BTC/USDT"
    GROUP BY minute_window
    ORDER BY minute_window DESC
    LIMIT 10`
  );

  await verifyQuery(
    "Query 2: Full Table Scan - COUNT & Thống kê toàn bộ",
    `SELECT 
      symbol,
      COUNT(*) AS total,
      ROUND(AVG(price), 2) AS avg_price,
      ROUND(MIN(price), 2) AS min_price,
      ROUND(MAX(price), 2) AS max_price,
      ROUND(SUM(volume), 2) AS total_volume
    FROM trade_ticks
    GROUP BY symbol
    ORDER BY symbol`
  );

  await tidb.$disconnect();
  await mysql.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await tidb.$disconnect();
  await mysql.$disconnect();
  process.exit(1);
});
