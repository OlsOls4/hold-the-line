import { writeFile } from "node:fs/promises";
import { analysisWarned } from "../server/analyse";
import { localFallbackAnalysis } from "../src/shared/analysis";
import { HARD_EVAL_SCENARIOS } from "../src/shared/scenarios-hard";
import type { EvalResultsFile, EvalScenarioResult } from "../src/shared/types";

/**
 * @brief Measure the regex baseline on the held-out synthetic scenarios.
 *
 * This does not call Gemini. Results are labelled as a local fallback run.
 */
async function main(): Promise<void>
{
  const results: EvalScenarioResult[] = [];
  for (const scenario of HARD_EVAL_SCENARIOS)
  {
    const started = Date.now();
    const analysis = localFallbackAnalysis(
      scenario.transcript,
      scenario.documentText,
      scenario.policyId ?? "bank",
      "Regex baseline.",
    );
    const flagged = analysisWarned(analysis);
    results.push({
      id: scenario.id,
      label: scenario.label,
      flagged,
      detectedSignals: [],
      timeToWarningMs: flagged ? Date.now() - started : null,
      notes: "Regex baseline on the held-out set. Not a Gemini run.",
      source: "local_fallback",
      error: null,
    });
  }

  const scam = results.filter((item) => item.label === "scam");
  const genuine = results.filter((item) => item.label === "genuine");
  const warningTimes = results
    .map((item) => item.timeToWarningMs)
    .filter((value): value is number => typeof value === "number");

  const file: EvalResultsFile = {
    status: "measured",
    ranAt: new Date().toISOString(),
    models: ["regex-baseline"],
    disclosure:
      "Measured regex baseline on the held-out synthetic set. Not a Gemini run and not real calls.",
    scenarioCount: results.length,
    scamCount: scam.length,
    genuineCount: genuine.length,
    truePositives: scam.filter((item) => item.flagged).length,
    falseNegatives: scam.filter((item) => !item.flagged).length,
    falseAlarms: genuine.filter((item) => item.flagged).length,
    trueNegatives: genuine.filter((item) => !item.flagged).length,
    meanTimeToWarningMs:
      warningTimes.length === 0
        ? null
        : Math.round(warningTimes.reduce((sum, value) => sum + value, 0) / warningTimes.length),
    precision: ratio(
      scam.filter((item) => item.flagged).length,
      scam.filter((item) => item.flagged).length + genuine.filter((item) => item.flagged).length,
    ),
    recall: ratio(scam.filter((item) => item.flagged).length, scam.length),
    falseAlarmIds: genuine.filter((item) => item.flagged).map((item) => item.id),
    split: "held-out",
    results,
  };

  await writeFile("public/fixtures/eval-local-results.json", `${JSON.stringify(file, null, 2)}\n`);
  console.log("Wrote public/fixtures/eval-local-results.json");
  console.log(
    `TP ${file.truePositives} FN ${file.falseNegatives} FA ${file.falseAlarms} TN ${file.trueNegatives} precision ${file.precision} recall ${file.recall}`,
  );
}

/**
 * @brief Divide two counts, or return null when the denominator is zero.
 * @param numerator Count on top
 * @param denominator Count below
 */
function ratio(numerator: number, denominator: number): number | null
{
  if (denominator === 0)
  {
    return null;
  }
  return Math.round((numerator / denominator) * 1000) / 1000;
}

void main();
