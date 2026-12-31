import { afterEach, describe, expect, it } from "vitest";
import { runAnalysis } from "../server/analyse";
import { setGeminiTestOverrides } from "../server/gemini";

describe("shared analysis pipeline", () =>
{
  afterEach(() =>
  {
    setGeminiTestOverrides(null, null);
    delete process.env.LIVE_MODE_ENABLED;
    delete process.env.GEMINI_API_KEY;
  });

  it("labels the local fallback when live mode is off", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "false";
    const result = await runAnalysis({
      callerText: "This won't send any money.",
      documentText: "Confirm transfer",
      policyId: "bank",
    });
    expect(result.analysis.source).toBe("local_fallback");
    expect(result.liveGemini).toBe(false);
    expect(result.analysis.claims.every((claim) => claim.source === "local_fallback")).toBe(true);
  });

  it("uses a mocked Gemini cross-check and Decision 2 scores", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    setGeminiTestOverrides(
      async () => ({
        draft: {
          callerIdentity: "bank",
          requestedAction: "tap Confirm",
          documentText: "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00",
          verificationQuestion: "Hang up, then call 159 yourself.",
          payee: "Safe Holdings",
          amount: "£2,400.00",
          account: "12345678",
          claims: [
            {
              status: "contradicted",
              callerQuote: "locks your account down",
              documentQuote: "Confirm transfer",
              explanation: "The caller says the tap protects the account, but the screen confirms a transfer.",
              box_2d: [172, 67, 205, 589],
            },
          ],
        },
        model: "gemini-helium",
        latencyMs: 18,
        attempts: 1,
      }),
      async () => ({
        scores: {
          safe_account: { noul: 0.91, confidence: 0.91 },
        },
        model: "gemini-decision-2",
        attempts: 1,
      }),
    );

    const result = await runAnalysis({
      callerText: "Tapping this just locks your account down.",
      documentText: "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00",
      policyId: "bank",
      imageBase64: "abc",
      imageMime: "image/png",
    });
    expect(result.analysis.source).toBe("gemini");
    expect(result.analysis.model).toBe("gemini-helium");
    expect(result.analysis.decisionModel).toBe("gemini-decision-2");
    expect(result.analysis.claims.some((claim) => claim.callerQuote === "locks your account down")).toBe(true);
    expect(result.analysis.warning).toBeTruthy();
  });

  it("falls back honestly when the mocked Gemini call throws", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    setGeminiTestOverrides(
      async () =>
      {
        throw new Error("upstream failed");
      },
      null,
    );
    const result = await runAnalysis({
      callerText: "This won't send any money.",
      documentText: "Confirm transfer",
      policyId: "bank",
    });
    expect(result.analysis.source).toBe("local_fallback");
    expect(result.analysis.fallbackReason).toMatch(/upstream failed/);
  });
});
