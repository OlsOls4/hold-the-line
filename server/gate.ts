const DAY_MS = 24 * 60 * 60 * 1000;

interface BudgetState
{
  dayKey: string;
  used: number;
}

const BUDGET: BudgetState = {
  dayKey: "",
  used: 0,
};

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
 * @brief Daily Gemini call budget. Defaults to 20 when live mode is on.
 */
export function dailyBudget(): number
{
  const parsed = Number(process.env.LIVE_DAILY_BUDGET || "20");
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 20;
}

/**
 * @brief Consume one call from the daily budget.
 */
export function takeBudgetSlot(): boolean
{
  const key = pacificDayKey();
  if (BUDGET.dayKey !== key)
  {
    BUDGET.dayKey = key;
    BUDGET.used = 0;
  }
  if (BUDGET.used >= dailyBudget())
  {
    return false;
  }
  BUDGET.used += 1;
  return true;
}

/**
 * @brief Remaining calls in today's budget.
 */
export function remainingBudget(): number
{
  const key = pacificDayKey();
  if (BUDGET.dayKey !== key)
  {
    return dailyBudget();
  }
  return Math.max(0, dailyBudget() - BUDGET.used);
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

void DAY_MS;
