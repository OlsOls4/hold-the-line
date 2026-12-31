import { consumeBudget, remainingPersistentBudget } from "./budget-store";

/**
 * @brief Return whether public Gemini calls are enabled.
 * Defaults to off. Visitor input must not reach Gemini unless this is set.
 */
export function liveModeEnabled(): boolean
{
  const value = process.env.LIVE_MODE_ENABLED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * @brief Daily Gemini call budget. Defaults to 20. Zero disables live calls.
 */
export function dailyBudget(): number
{
  const raw = process.env.LIVE_DAILY_BUDGET;
  if (raw === undefined || raw.trim() === "")
  {
    return 20;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0)
  {
    return 20;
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
