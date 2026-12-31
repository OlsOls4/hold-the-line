import { writeFile } from "node:fs/promises";
import { buildLedger } from "../src/shared/ledger";
import { EVAL_SCENARIOS } from "../src/shared/scenarios";
import type { EvalResultsFile, EvalScenarioResult } from "../src/shared/types";

/**
 * @brief Measure the local evidence ledger on the disclosed synthetic scenarios.
 *
 * This does not call Gemini. Results are labelled as a local ledger run.
 */
async function main(): Promise<void>
{
  const results: EvalScenarioResult[] = [];
  for (const scenario of EVAL_SCENARIOS)
  {
    const started = Date.now();
    const policyId = scenario.id.includes("supplier") ? "supplier" : "bank";
    const ledger = buildLedger(scenario.transcript, scenario.documentText, policyId);
    const flagged = Boolean(ledger.warning);
    results.push({
      id: scenario.id,
      label: scenario.label,
      flagged,
      detectedSignals: [],
      timeToWarningMs: flagged ? Date.now() - started : null,
      notes: "Local evidence ledger. Not a Gemini run.",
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
    models: ["local-ledger"],
    disclosure:
      "Measured by the local evidence ledger on labelled synthetic scenarios. Not a Gemini run and not real calls. The local patterns were checked against this disclosed set.",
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

  await writeFile("public/fixtures/eval-local-results.json", `${JSON.stringify(file, null, 2)}\n`);
  console.log("Wrote public/fixtures/eval-local-results.json");
  console.log(
    `TP ${file.truePositives} FN ${file.falseNegatives} FA ${file.falseAlarms} TN ${file.trueNegatives}`,
  );
}

void main();
