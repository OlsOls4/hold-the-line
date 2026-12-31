import { writeFile } from "node:fs/promises";
import { flaggedFromScores, readApiKey, scoreSignals } from "../server/gemini";
import { detectSignals } from "../src/shared/signals";
import { EVAL_SCENARIOS } from "../src/shared/scenarios";
import type { EvalResultsFile, EvalScenarioResult } from "../src/shared/types";

/**
 * @brief Run the labelled synthetic scenarios and write measured results.
 *
 * Without a key the script leaves the eval page at "not yet run".
 */
async function main(): Promise<void>
{
  const key = readApiKey();
  if (!key)
  {
    console.error("GEMINI_API_KEY is not set. Evaluation was not run.");
    process.exitCode = 1;
    return;
  }

  const results: EvalScenarioResult[] = [];
  for (const scenario of EVAL_SCENARIOS)
  {
    const started = Date.now();
    const text = `${scenario.transcript}\n${scenario.documentText}`;
    let detected = detectSignals(text, 0).map((hit) => hit.id);
    let notes = "Local heuristic scan.";
    try
    {
      const scores = await scoreSignals(key, text);
      detected = [...new Set([...detected, ...flaggedFromScores(scores)])];
      notes = "Gemini Decision scores plus local scan.";
    }
    catch (error)
    {
      notes = error instanceof Error ? error.message : "Decision call failed.";
    }
    const flagged = detected.length > 0;
    results.push({
      id: scenario.id,
      label: scenario.label,
      flagged,
      detectedSignals: detected,
      timeToWarningMs: flagged ? Date.now() - started : null,
      notes,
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
    models: ["gemini-decision-2"],
    disclosure: "Measured on labelled synthetic scenarios. Not real calls.",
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
    results,
  };

  await writeFile("public/fixtures/eval-results.json", `${JSON.stringify(file, null, 2)}\n`);
  console.log("Wrote public/fixtures/eval-results.json");
}

void main();
