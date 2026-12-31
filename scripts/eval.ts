import { writeFile } from "node:fs/promises";
import { analysisWarned, runAnalysis } from "../server/analyse";
import { readApiKey, setGeminiAttemptHook, setGeminiTestOverrides } from "../server/gemini";
import { liveModeEnabled } from "../server/gate";
import { localFallbackAnalysis, type AnalysisResult } from "../src/shared/analysis";
import { HARD_EVAL_SCENARIOS } from "../src/shared/scenarios-hard";
import type { EvalResultsFile, EvalScenarioResult, EvalScoreBlock } from "../src/shared/types";

/**
 * @brief Measure Gemini against the regex baseline on the held-out set.
 *
 * Failed Gemini calls are recorded as errors. The file is never marked measured
 * if every Gemini call failed.
 */
async function main(): Promise<void>
{
  const key = readApiKey();
  const apiBase = process.env.HOLD_THE_LINE_API_BASE?.trim() ?? "";
  if (!key && apiBase === "")
  {
    console.error("GEMINI_API_KEY is not set. Evaluation was not run.");
    process.exitCode = 1;
    return;
  }
  if (key && !liveModeEnabled())
  {
    process.env.LIVE_MODE_ENABLED = "true";
  }
  setGeminiAttemptHook(() => undefined);
  setGeminiTestOverrides(null, null);

  const geminiResults: EvalScenarioResult[] = [];
  const baselineResults: EvalScenarioResult[] = [];
  let geminiErrors = 0;
  const models = new Set<string>();

  for (const scenario of HARD_EVAL_SCENARIOS)
  {
    const policyId = scenario.policyId ?? "bank";
    const baselineStarted = Date.now();
    const baseline = localFallbackAnalysis(
      scenario.transcript,
      scenario.documentText,
      policyId,
      "Regex baseline.",
    );
    baselineResults.push({
      id: scenario.id,
      label: scenario.label,
      flagged: analysisWarned(baseline),
      detectedSignals: [],
      timeToWarningMs: analysisWarned(baseline) ? Date.now() - baselineStarted : null,
      notes: "Regex baseline. Not a Gemini run.",
      source: "local_fallback",
      error: null,
    });

    const started = Date.now();
    try
    {
      const result = key
        ? await runAnalysis({
          callerText: scenario.transcript,
          documentText: scenario.documentText,
          policyId,
        })
        : await analyseViaPublishedApi(apiBase, {
          callerText: scenario.transcript,
          documentText: scenario.documentText,
          policyId,
        });
      if (result.analysis.source !== "gemini")
      {
        geminiErrors += 1;
        geminiResults.push({
          id: scenario.id,
          label: scenario.label,
          flagged: false,
          detectedSignals: [],
          timeToWarningMs: null,
          notes: result.message,
          source: "error",
          error: result.analysis.fallbackReason || result.message,
        });
        continue;
      }
      if (result.analysis.model)
      {
        models.add(result.analysis.model);
      }
      if (result.analysis.decisionModel)
      {
        models.add(result.analysis.decisionModel);
      }
      geminiResults.push({
        id: scenario.id,
        label: scenario.label,
        flagged: analysisWarned(result.analysis),
        detectedSignals: result.analysis.decisionScores.filter((score) => score.flagged).map((score) => score.id),
        timeToWarningMs: analysisWarned(result.analysis) ? Date.now() - started : null,
        notes: result.message,
        source: "gemini",
        error: null,
      });
    }
    catch (error)
    {
      geminiErrors += 1;
      geminiResults.push({
        id: scenario.id,
        label: scenario.label,
        flagged: false,
        detectedSignals: [],
        timeToWarningMs: null,
        notes: error instanceof Error ? error.message : "Gemini call failed.",
        source: "error",
        error: error instanceof Error ? error.message : "Gemini call failed.",
      });
    }
  }

  const measuredGemini = geminiResults.filter((item) => item.source === "gemini");
  const status: EvalResultsFile["status"] =
    geminiErrors === 0 ? "measured" : measuredGemini.length === 0 ? "failed" : "partial";
  const geminiBlock = scoreBlock(measuredGemini);
  const baselineBlock = scoreBlock(baselineResults);

  const file: EvalResultsFile = {
    status,
    ranAt: new Date().toISOString(),
    models: [...models],
    disclosure:
      status === "measured"
        ? "Measured Gemini results on the held-out synthetic set, shown beside the regex baseline. Not real calls."
        : `Gemini evaluation ${status}. ${geminiErrors} scenario(s) failed and were not counted as measured Gemini results.`,
    scenarioCount: HARD_EVAL_SCENARIOS.length,
    scamCount: HARD_EVAL_SCENARIOS.filter((item) => item.label === "scam").length,
    genuineCount: HARD_EVAL_SCENARIOS.filter((item) => item.label === "genuine").length,
    truePositives: geminiBlock.truePositives,
    falseNegatives: geminiBlock.falseNegatives,
    falseAlarms: geminiBlock.falseAlarms,
    trueNegatives: geminiBlock.trueNegatives,
    meanTimeToWarningMs: geminiBlock.meanTimeToWarningMs,
    results: geminiResults,
    geminiErrors,
    baseline: baselineBlock,
  };

  await writeFile("public/fixtures/eval-results.json", `${JSON.stringify(file, null, 2)}\n`);
  console.log(`Wrote public/fixtures/eval-results.json (${status})`);
  if (status !== "measured")
  {
    process.exitCode = 1;
  }
}

/**
 * @brief Ask the published app to score one held-out scenario.
 * @param apiBase Published app origin
 * @param input Scenario text
 */
async function analyseViaPublishedApi(
  apiBase: string,
  input: { callerText: string; documentText: string; policyId: string },
): Promise<{ analysis: AnalysisResult; message: string }>
{
  const response = await fetch(`${apiBase.replace(/\/$/, "")}/api/analyse`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body: unknown = await response.json();
  if (!body || typeof body !== "object")
  {
    throw new Error(`Published analyse returned ${response.status}.`);
  }
  const record = body as { analysis?: AnalysisResult; message?: unknown };
  if (!record.analysis || typeof record.analysis.source !== "string")
  {
    throw new Error(`Published analyse returned ${response.status} without an analysis.`);
  }
  return {
    analysis: record.analysis,
    message: typeof record.message === "string" ? record.message : `HTTP ${response.status}`,
  };
}

/**
 * @brief Count warnings on scam and genuine rows that actually ran.
 * @param results Scenario results
 */
function scoreBlock(results: EvalScenarioResult[]): EvalScoreBlock
{
  const scam = results.filter((item) => item.label === "scam");
  const genuine = results.filter((item) => item.label === "genuine");
  const warningTimes = results
    .map((item) => item.timeToWarningMs)
    .filter((value): value is number => typeof value === "number");
  return {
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
}

void main();
