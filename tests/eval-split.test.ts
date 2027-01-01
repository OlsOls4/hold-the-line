import { describe, expect, it } from "vitest";
import { getDevEvalScenarios } from "../src/shared/scenarios-dev";
import { getHardEvalScenarios } from "../src/shared/scenarios-hard";

describe("evaluation splits", () =>
{
  it("keeps a balanced held-out set of at least 40 scenarios", () =>
  {
    const heldOut = getHardEvalScenarios();
    const scam = heldOut.filter((item) => item.label === "scam");
    const genuine = heldOut.filter((item) => item.label === "genuine");
    const ids = heldOut.map((item) => item.id);

    expect(heldOut.length).toBeGreaterThanOrEqual(40);
    expect(scam.length).toBe(genuine.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("hard-genuine-supplier-known");
    expect(ids).toContain("hard-genuine-urgent-delivery");
    expect(ids).toContain("hold-uk-bank-stay-on-line");
    expect(ids).toContain("hold-hmrc-gift-cards");
    expect(ids).toContain("hold-courier-fee-code");
    expect(ids).toContain("hold-romance-safe-account");
    expect(ids).toContain("hold-investment-wallet");
    expect(ids).toContain("hold-invoice-redirect");
    expect(ids).toContain("hold-injection-ignore-warning");
  });

  it("keeps the development split separate from the held-out set", () =>
  {
    const heldOutIds = new Set(getHardEvalScenarios().map((item) => item.id));
    const overlap = getDevEvalScenarios().filter((item) => heldOutIds.has(item.id));
    expect(getDevEvalScenarios().length).toBeGreaterThan(20);
    expect(overlap).toEqual([]);
    expect(getDevEvalScenarios().some((item) => item.id === "dev-hard-genuine-supplier-on-file")).toBe(true);
  });
});
