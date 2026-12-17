import { Pool, types, type PoolClient, type QueryResultRow } from "pg";

// Return DATE columns as plain YYYY-MM-DD strings so they map directly onto <input type="date">.
types.setTypeParser(1082, (value) => value);
// TIMESTAMP WITHOUT TIME ZONE (used by `date_col::text` casts) as the plain text value,
// so `submission_date::text` yields "YYYY-MM-DD" and not a UTC-shifted Date string.
types.setTypeParser(1114, (value) => value);
// BIGINT (file sizes) as numbers; document sizes stay far below Number.MAX_SAFE_INTEGER.
types.setTypeParser(20, (value) => Number(value));

const connectionString = process.env.DATABASE_URL;

declare global {
  // eslint-disable-next-line no-var
  var __vipPool: Pool | undefined;
}

function createPool(): Pool {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  return new Pool({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export function getPool(): Pool {
  if (!global.__vipPool) {
    global.__vipPool = createPool();
  }
  return global.__vipPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await getPool().query<T>(text, params);
  return result.rows;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
