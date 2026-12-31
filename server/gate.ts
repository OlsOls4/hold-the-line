import { consumeBudget, remainingPersistentBudget } from "./budget-store";

const PUBLISHED_DAILY_BUDGET = 150;
const LOCAL_DAILY_BUDGET = 20;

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
 * @brief Daily Gemini call budget. Local default 20. Published default 150. Zero disables live calls.
 */
export function dailyBudget(): number
{
  const raw = process.env.LIVE_DAILY_BUDGET;
  if (raw === undefined || raw.trim() === "")
  {
    return publishedHost() ? PUBLISHED_DAILY_BUDGET : LOCAL_DAILY_BUDGET;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0)
  {
    return publishedHost() ? PUBLISHED_DAILY_BUDGET : LOCAL_DAILY_BUDGET;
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
function publishedHost(): boolean
{
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== ""
    || process.env.HOLD_PUBLISHED_RUNTIME === "1";
}
