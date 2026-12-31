import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql, sqlBudgetEnabled } from "./db";

export interface BudgetSnapshot
{
  dayKey: string;
  used: number;
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_STORE = join(ROOT, "data", "budget.json");

let writeChain: Promise<void> = Promise.resolve();

/**
 * @brief Path of the persistent daily budget file.
 */
export function budgetStorePath(): string
{
  return process.env.BUDGET_STORE_PATH?.trim() || DEFAULT_STORE;
}

/**
 * @brief Read today's used-call count from the persistent store.
 */
export async function readBudget(): Promise<BudgetSnapshot>
{
  const dayKey = pacificDayKey();
  if (sqlBudgetEnabled())
  {
    await ensureBudgetTable();
    const rows = await sql<{ day_key: string; used: number }>(
      "select day_key, used from gemini_budget where day_key = $1",
      [dayKey],
    );
    const row = rows[0];
    return row ? { dayKey: row.day_key, used: row.used } : { dayKey, used: 0 };
  }
  const stored = await readStore();
  if (!stored || stored.dayKey !== dayKey)
  {
    return { dayKey, used: 0 };
  }
  return stored;
}

/**
 * @brief Consume one or more upstream attempts from today's persistent budget.
 * @param attempts Number of upstream Gemini attempts to count
 * @param limit Daily budget
 */
export async function consumeBudget(attempts: number, limit: number): Promise<boolean>
{
  const count = Math.max(1, Math.floor(attempts));
  let allowed = false;
  writeChain = writeChain.then(async () =>
  {
    const current = await readBudget();
    if (current.used + count > limit)
    {
      allowed = false;
      return;
    }
    if (sqlBudgetEnabled())
    {
      await ensureBudgetTable();
      await sql(
        `insert into gemini_budget (day_key, used) values ($1, $2)
         on conflict (day_key) do update set used = gemini_budget.used + $3`,
        [current.dayKey, count, count],
      );
    }
    else
    {
      await writeStore({ dayKey: current.dayKey, used: current.used + count });
    }
    allowed = true;
  });
  await writeChain;
  return allowed;
}

/**
 * @brief Remaining calls in today's persistent budget.
 * @param limit Daily budget
 */
export async function remainingPersistentBudget(limit: number): Promise<number>
{
  const current = await readBudget();
  return Math.max(0, limit - current.used);
}

/**
 * @brief Reset the in-process write queue. Used by tests.
 */
export function resetBudgetQueue(): void
{
  writeChain = Promise.resolve();
}

/**
 * @brief Create the budget table when the published database is available.
 */
async function ensureBudgetTable(): Promise<void>
{
  await sql(`
    create table if not exists gemini_budget (
      day_key text primary key,
      used integer not null default 0
    )
  `);
}

/**
 * @brief Read the budget file if it exists.
 */
async function readStore(): Promise<BudgetSnapshot | null>
{
  try
  {
    const raw = await readFile(budgetStorePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object")
    {
      return null;
    }
    const record = parsed as { dayKey?: unknown; used?: unknown };
    if (typeof record.dayKey !== "string" || typeof record.used !== "number")
    {
      return null;
    }
    return { dayKey: record.dayKey, used: record.used };
  }
  catch
  {
    return null;
  }
}

/**
 * @brief Atomically replace the budget file.
 * @param snapshot Budget snapshot
 */
async function writeStore(snapshot: BudgetSnapshot): Promise<void>
{
  const path = budgetStorePath();
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.${process.pid}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  await rename(tempPath, path);
}

/**
 * @brief Day key in Pacific time, matching Gemini daily quota reset.
 */
function pacificDayKey(): string
{
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
