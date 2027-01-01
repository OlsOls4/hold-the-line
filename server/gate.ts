import { consumeBudget, remainingPersistentBudget } from "./budget-store";

const PUBLISHED_DAILY_BUDGET = 300;
const LOCAL_DAILY_BUDGET = 20;
const PUBLISHED_RESTORE_DAY = "2027-01-01";
const PUBLISHED_USED_BEFORE_RESTORE = 900;

/**
 * @brief Return whether public Gemini calls are enabled.
 * Local runs default to off. A published app defaults to on only when a key is present,
 * unless LIVE_MODE_ENABLED is set explicitly.
 */
export function liveModeEnabled(): boolean
{
  const value = process.env.LIVE_MODE_ENABLED?.trim().toLowerCase();
  if (value === "1" || value === "true" || value === "yes")
  {
    return true;
  }
  if (value === "0" || value === "false" || value === "no")
  {
    return false;
  }
  return publishedHost() && Boolean(process.env.GEMINI_API_KEY?.trim());
}

/**
 * @brief Daily Gemini call budget. Local default 20. Published default 300. Zero disables live calls.
 * On 1 January 2027 Pacific the published cap is 1200, because 900 attempts were already counted that day.
 */
export function dailyBudget(): number
{
  const raw = process.env.LIVE_DAILY_BUDGET;
  if (raw === undefined || raw.trim() === "")
  {
    return publishedHost() ? publishedDailyBudget() : LOCAL_DAILY_BUDGET;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0)
  {
    return publishedHost() ? publishedDailyBudget() : LOCAL_DAILY_BUDGET;
  }
  return Math.floor(parsed);
}

/**
 * @brief Consume upstream Gemini attempts from the persistent daily budget.
 * @param attempts Number of upstream attempts, including fallback models
 */
export async function takeBudgetSlots(attempts = 1): Promise<boolean>
{
  const limit = dailyBudget();
  if (limit <= 0)
  {
    return false;
  }
  return consumeBudget(attempts, limit);
}

/**
 * @brief Remaining calls in today's persistent budget.
 */
export async function remainingBudget(): Promise<number>
{
  return remainingPersistentBudget(dailyBudget());
}

/**
 * @brief Return whether this process is the published app host.
 */
export function publishedHost(): boolean
{
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== ""
    || process.env.HOLD_PUBLISHED_RUNTIME === "1";
}

/**
 * @brief Published daily cap, including the one-day restore after the 900-call count was used up.
 */
function publishedDailyBudget(): number
{
  if (pacificDayKey() === PUBLISHED_RESTORE_DAY)
  {
    return PUBLISHED_DAILY_BUDGET + PUBLISHED_USED_BEFORE_RESTORE;
  }
  return PUBLISHED_DAILY_BUDGET;
}

/**
 * @brief Day key in Pacific time, matching the published budget reset.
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
