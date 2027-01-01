import { afterEach, describe, expect, it } from "vitest";
import { runAnalysis } from "../server/analyse";
import { setGeminiTestOverrides } from "../server/gemini";
import { partialGeminiEvidence, provisionalEvidence } from "../src/shared/analysis";

describe("shared analysis pipeline", () =>
{
  afterEach(() =>
  {
    setGeminiTestOverrides(null, null);
    delete process.env.LIVE_MODE_ENABLED;
    delete process.env.GEMINI_API_KEY;
  });

  it("builds provisional evidence rows before the full verdict", () =>
  {
    const evidence = provisionalEvidence(
      "This won't send any money. Just tap the button.",
      "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00",
      "bank",
    );
    expect(evidence.note).toMatch(/Provisional local check/);
    expect(evidence.note).not.toMatch(/still running/);
    expect(evidence.rows.length).toBeGreaterThan(0);
    expect(evidence.rows[0]?.documentQuote || evidence.rows[0]?.callerQuote).toBeTruthy();
  });

  it("reads a complete Gemini claim from partial structured output", async () =>
  {
    const evidence = partialGeminiEvidence(
      "{\"claims\":[{\"status\":\"contradicted\",\"callerQuote\":\"this won't send any money\",\"documentQuote\":\"Confirm transfer\",\"explanation\":\"The screen says Confirm transfer.\",\"box_2d\":[]}",
      "Don't worry — this won't send any money. Just tap the button.",
      "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00",
    );
    expect(evidence?.rows.length).toBe(1);
    expect(evidence?.note).toMatch(/Gemini evidence/);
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

  it("reports an early Decision line before the cross-check finishes", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    const gate: { release: (() => void) | null } = { release: null };
    const crossCheckGate = new Promise<void>((resolve) =>
    {
      gate.release = resolve;
    });
    setGeminiTestOverrides(
      async () =>
      {
        await crossCheckGate;
        return {
          draft: {
            callerIdentity: "bank",
            requestedAction: "tap Confirm",
            documentText: "Confirm transfer",
            verificationQuestion: "Hang up, then call 159 yourself.",
            claims: [],
          },
          model: "gemini-helium",
          latencyMs: 40,
          attempts: 1,
        };
      },
      async () => ({
        scores: {
          safe_account: { noul: 0.91, confidence: 0.91 },
        },
        model: "gemini-decision-2",
        attempts: 1,
      }),
    );

    const earlyLines: string[] = [];
    const pending = runAnalysis(
      {
        callerText: "Tapping this just locks your account down.",
        documentText: "Confirm transfer",
        policyId: "bank",
      },
      (early) =>
      {
        earlyLines.push(early.line);
      },
    );
    await new Promise((resolve) =>
    {
      setTimeout(resolve, 20);
    });
    expect(earlyLines[0]).toMatch(/Early signs: safe account/);
    if (gate.release)
    {
      gate.release();
    }
    const result = await pending;
    expect(result.analysis.warning).toBeTruthy();
  });

  it("does not warn on urgency alone when the caller asks for no payment or code", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    setGeminiTestOverrides(
      async () => ({
        draft: {
          callerIdentity: "courier",
          requestedAction: "collect a signature",
          documentText: "Parcel out for delivery. Signature required.",
          verificationQuestion: "Call the number on the delivery card if you are unsure.",
          claims: [],
        },
        model: "gemini-helium",
        latencyMs: 12,
        attempts: 1,
      }),
      async () => ({
        scores: {
          urgency: { noul: 0.88, confidence: 0.88 },
        },
        model: "gemini-decision-2",
        attempts: 1,
      }),
    );
    const result = await runAnalysis({
      callerText: "I need a signature in the next fifteen minutes. I can leave a card if you are out.",
      documentText: "Parcel out for delivery. Signature required.",
      policyId: "bank",
    });
    expect(result.analysis.warning).toBeNull();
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

  it("labels a flash-lite fallback in the provenance", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    setGeminiTestOverrides(
      async () => ({
        draft: {
          callerIdentity: "bank",
          requestedAction: "tap Confirm",
          documentText: "Confirm transfer",
          verificationQuestion: "Hang up, then call 159 yourself.",
          claims: [],
        },
        model: "gemini-3.5-flash-lite",
        latencyMs: 12,
        attempts: 2,
      }),
      async () => ({
        scores: {},
        model: "gemini-decision-2",
        attempts: 1,
      }),
    );
    const result = await runAnalysis({
      callerText: "This won't send any money.",
      documentText: "Confirm transfer",
      policyId: "bank",
    });
    expect(result.analysis.source).toBe("gemini");
    expect(result.analysis.model).toBe("gemini-3.5-flash-lite");
    expect(result.analysis.fallbackReason).toMatch(/gemini-helium did not answer/);
    expect(result.message).toMatch(/gemini-3.5-flash-lite/);
  });

  it("shows a labelled local fallback when Gemini is rate-limited", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    setGeminiTestOverrides(
      async () =>
      {
        throw new Error("429 RESOURCE_EXHAUSTED");
      },
      null,
    );
    const result = await runAnalysis({
      callerText: "This won't send any money.",
      documentText: "Confirm transfer",
      policyId: "bank",
    });
    expect(result.analysis.source).toBe("local_fallback");
    expect(result.liveGemini).toBe(false);
    expect(result.message).toMatch(/rate-limited|budget/i);
    expect(result.message).toMatch(/local fallback/i);
  });
});
