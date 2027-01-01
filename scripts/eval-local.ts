import { writeFile } from "node:fs/promises";
import { analysisWarned } from "../server/analyse";
import { localFallbackAnalysis } from "../src/shared/analysis";
import { EXTERNAL_EVAL_SCENARIOS } from "../src/shared/scenarios-external";
import { HARD_EVAL_SCENARIOS } from "../src/shared/scenarios-hard";
import type { EvalResultsFile, EvalScenario, EvalScenarioResult } from "../src/shared/types";
import { ocrImage } from "./ocr";

/**
 * @brief Measure the regex baseline on the held-out synthetic scenarios.
 *
 * This does not call Gemini. Results are labelled as a local fallback run.
 */
async function main(): Promise<void>
{
  const external = process.env.EVAL_SPLIT === "external";
  const scenarios: EvalScenario[] = external ? EXTERNAL_EVAL_SCENARIOS : HARD_EVAL_SCENARIOS;
  const results: EvalScenarioResult[] = [];
  for (const scenario of scenarios)
  {
    const started = Date.now();
    const documentText = external && scenario.imagePath
      ? await ocrImage(scenario.imagePath)
      : scenario.documentText;
    const analysis = localFallbackAnalysis(
      scenario.transcript,
      documentText,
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
      notes: external && scenario.imagePath
        ? `Regex baseline on the external set. Photo case used Tesseract OCR. Source: ${scenario.sourceUrl ?? "none"}.`
        : external
          ? `Regex baseline on the external set. Source: ${scenario.sourceUrl ?? "none"}.`
          : "Regex baseline on the held-out set. Not a Gemini run.",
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
    disclosure: external
      ? "Measured regex baseline on the external held-out set. Photo cases used Tesseract OCR of the same image. Not a Gemini run and not real calls."
      : "Measured regex baseline on the held-out synthetic set. Not a Gemini run and not real calls.",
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
    split: external ? "external" : "held-out",
    results,
  };

  const outputPath = external
    ? "public/fixtures/eval-external-local-results.json"
    : "public/fixtures/eval-local-results.json";
  await writeFile(outputPath, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`Wrote ${outputPath}`);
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
