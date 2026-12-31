import { describe, expect, it } from "vitest";
import { analysisFromGeminiDraft } from "../src/shared/analysis";
import { quoteExistsVerbatim, quotesAreDisplayable } from "../src/shared/quotes";

describe("verbatim quote checks", () =>
{
  it("accepts a quote that appears in the source", () =>
  {
    expect(quoteExistsVerbatim("This won't send any money.", "won't send any money")).toBe(true);
  });

  it("rejects a paraphrased quote", () =>
  {
    expect(quoteExistsVerbatim("This won't send any money.", "no funds will leave")).toBe(false);
  });

  it("requires at least one claimed quote", () =>
  {
    expect(quotesAreDisplayable("hello", "world", "", "")).toBe(false);
  });

  it("drops Gemini claims whose quotes are not verbatim", () =>
  {
    const analysis = analysisFromGeminiDraft(
      {
        documentText: "Confirm transfer",
        claims: [
          {
            status: "contradicted",
            callerQuote: "no funds will leave",
            documentQuote: "Confirm transfer",
            explanation: "Paraphrase should not be shown.",
            box_2d: [10, 10, 20, 40],
          },
        ],
      },
      "This won't send any money.",
      "Confirm transfer",
      "gemini-helium",
      12,
    );
    expect(analysis.claims).toHaveLength(0);
    expect(analysis.unverifiedClaimCount).toBe(1);
    expect(analysis.source).toBe("gemini");
  });
});
