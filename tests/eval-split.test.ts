import { describe, expect, it } from "vitest";
import { EVAL_SCENARIOS } from "../src/shared/scenarios";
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
    expect(ids).toContain("hold-quiet-holding-account");
    expect(ids).toContain("hold-quiet-read-code");
    expect(heldOut.length).toBeGreaterThanOrEqual(50);
  });

  it("does not reuse a development transcript in the held-out set", () =>
  {
    const development = [...EVAL_SCENARIOS, ...getDevEvalScenarios()];
    const heldOut = getHardEvalScenarios();
    const developmentTranscripts = new Set(development.map((item) => item.transcript.trim().toLowerCase()));
    const reused = heldOut.filter((item) => developmentTranscripts.has(item.transcript.trim().toLowerCase()));
    expect(reused.map((item) => item.id)).toEqual([]);
    const police = heldOut.find((item) => item.id === "hold-police-safe-account");
    const remote = heldOut.find((item) => item.id === "hold-tech-support-remote");
    expect(police?.transcript).not.toContain("Move your funds to a safe account immediately");
    expect(remote?.transcript).not.toContain("Download AnyDesk right now");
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
