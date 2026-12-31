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
});
