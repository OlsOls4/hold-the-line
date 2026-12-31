import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const cache = globalThis as unknown as { dbPool?: pg.Pool; dbLocal?: Promise<PGlite> };

/**
 * @brief Run a parameterised query against Postgres or local PGlite.
 * @param text SQL text
 * @param params Query parameters
 */
export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]>
{
  const databaseUrl = readDatabaseUrl();
  if (databaseUrl !== "")
  {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (publishedHost() && !building && process.env.NODE_ENV !== "test")
  {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) =>
  {
    cache.dbLocal = undefined;
    throw error;
  });
  return (await (await cache.dbLocal).query<T>(text, params)).rows;
}

/**
 * @brief Return whether a durable SQL budget store should be used.
 */
export function sqlBudgetEnabled(): boolean
{
  return readDatabaseUrl() !== "" || publishedHost();
}

/**
 * @brief Read the Postgres connection string, if the host supplied one.
 */
function readDatabaseUrl(): string
{
  return process.env.DATABASE_URL?.trim() ?? "";
}

/**
 * @brief Return whether this process is the published app host.
 */
function publishedHost(): boolean
{
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== ""
    || process.env.HOLD_PUBLISHED_RUNTIME === "1";
}

/**
 * @brief Start a local PGlite database for development.
 */
async function startLocal(): Promise<PGlite>
{
  const db = new PGlite(process.env.NODE_ENV === "production" ? undefined : ".pglite");
  await db.exec(`
    create table if not exists gemini_budget (
      day_key text primary key,
      used integer not null default 0
    );
  `);
  return db;
}
