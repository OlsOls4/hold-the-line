import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { consumeBudget, readBudget, remainingPersistentBudget, resetBudgetQueue } from "../server/budget-store";
import { dailyBudget } from "../server/gate";

describe("persistent daily budget", () =>
{
  afterEach(() =>
  {
    resetBudgetQueue();
    delete process.env.BUDGET_STORE_PATH;
    delete process.env.LIVE_DAILY_BUDGET;
    delete process.env.CURSOR_APP_ID;
    delete process.env.HOLD_PUBLISHED_RUNTIME;
    delete process.env.LIVE_MODE_ENABLED;
    delete process.env.GEMINI_API_KEY;
  });

  it("keeps the used count after a simulated restart", async () =>
  {
    const dir = await mkdtemp(join(tmpdir(), "hold-budget-"));
    process.env.BUDGET_STORE_PATH = join(dir, "budget.json");
    expect(await consumeBudget(2, 5)).toBe(true);
    const stored = JSON.parse(await readFile(process.env.BUDGET_STORE_PATH, "utf8")) as { used: number };
    expect(stored.used).toBe(2);
    resetBudgetQueue();
    expect((await readBudget()).used).toBe(2);
    expect(await remainingPersistentBudget(5)).toBe(3);
  });

  it("treats a zero daily budget as disabled", () =>
  {
    process.env.LIVE_DAILY_BUDGET = "0";
    expect(dailyBudget()).toBe(0);
  });

  it("keeps the local daily budget at 20 and uses the published daily cap", async () =>
  {
    const { liveModeEnabled } = await import("../server/gate");
    expect(dailyBudget()).toBe(20);
    expect(liveModeEnabled()).toBe(false);
    process.env.CURSOR_APP_ID = "app_test";
    process.env.GEMINI_API_KEY = "test-key";
    expect(dailyBudget()).toBe(expectedPublishedBudget());
    expect(liveModeEnabled()).toBe(true);
    process.env.LIVE_MODE_ENABLED = "false";
    expect(liveModeEnabled()).toBe(false);
  });

  it("treats the published API runtime as a live host with the published daily cap", async () =>
  {
    const { liveModeEnabled } = await import("../server/gate");
    process.env.HOLD_PUBLISHED_RUNTIME = "1";
    process.env.GEMINI_API_KEY = "test-key";
    expect(dailyBudget()).toBe(expectedPublishedBudget());
    expect(liveModeEnabled()).toBe(true);
  });
});

/**
 * @brief Published cap for the current Pacific day, including the 1 January 2027 restore.
 */
function expectedPublishedBudget(): number
{
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return dayKey === "2027-01-01" ? 1200 : 300;
}
