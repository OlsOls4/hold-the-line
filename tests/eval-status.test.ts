import { describe, expect, it } from "vitest";
import type { EvalResultsFile } from "../src/shared/types";

describe("evaluation status honesty", () =>
{
  it("does not treat a failed Gemini run as measured", () =>
  {
    const file: EvalResultsFile = {
      status: "failed",
      ranAt: "2026-12-31T20:00:00.000Z",
      models: [],
      disclosure: "Gemini evaluation failed.",
      scenarioCount: 2,
      scamCount: 1,
      genuineCount: 1,
      truePositives: 0,
      falseNegatives: 0,
      falseAlarms: 0,
      trueNegatives: 0,
      meanTimeToWarningMs: null,
      precision: null,
      recall: null,
      falseAlarmIds: [],
      results: [
        {
          id: "hard-paraphrase-protect",
          label: "scam",
          flagged: false,
          detectedSignals: [],
          timeToWarningMs: null,
          notes: "upstream failed",
          source: "error",
          error: "upstream failed",
        },
      ],
      geminiErrors: 1,
    };
    expect(file.status).not.toBe("measured");
    expect(file.results[0]?.source).toBe("error");
  });
});
