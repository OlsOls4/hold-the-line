import { readFile, writeFile } from "node:fs/promises";
import { analysisWarned, runAnalysis } from "../server/analyse";
import { readApiKey, setGeminiAttemptHook, setGeminiTestOverrides } from "../server/gemini";
import { liveModeEnabled } from "../server/gate";
import { localFallbackAnalysis, type AnalysisResult } from "../src/shared/analysis";
import { DEV_EVAL_SCENARIOS } from "../src/shared/scenarios-dev";
import { EXTERNAL_EVAL_SCENARIOS } from "../src/shared/scenarios-external";
import { HARD_EVAL_SCENARIOS } from "../src/shared/scenarios-hard";
import type { EvalResultsFile, EvalScenario, EvalScenarioResult, EvalScoreBlock } from "../src/shared/types";
import { ocrImage } from "./ocr";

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

  const split = process.env.EVAL_SPLIT === "dev"
    ? "dev"
    : process.env.EVAL_SPLIT === "external"
      ? "external"
      : "held-out";
  const scenarios: EvalScenario[] = split === "dev"
    ? DEV_EVAL_SCENARIOS
    : split === "external"
      ? EXTERNAL_EVAL_SCENARIOS
      : HARD_EVAL_SCENARIOS;
  const outputPath = split === "dev"
    ? "public/fixtures/eval-dev-results.json"
    : split === "external"
      ? "public/fixtures/eval-external-results.json"
      : "public/fixtures/eval-results.json";

  const geminiResults: EvalScenarioResult[] = [];
  const baselineResults: EvalScenarioResult[] = [];
  let geminiErrors = 0;
  const models = new Set<string>();

  for (const scenario of scenarios)
  {
    const policyId = scenario.policyId ?? "bank";
    const baselineStarted = Date.now();
    const baselineDocument = await baselineDocumentText(scenario, split);
    const baseline = localFallbackAnalysis(
      scenario.transcript,
      baselineDocument.text,
      policyId,
      "Regex baseline.",
    );
    baselineResults.push({
      id: scenario.id,
      label: scenario.label,
      flagged: analysisWarned(baseline),
      detectedSignals: [],
      timeToWarningMs: analysisWarned(baseline) ? Date.now() - baselineStarted : null,
      notes: baselineDocument.note,
      source: "local_fallback",
      error: null,
    });

    const started = Date.now();
    try
    {
      const image = await loadScenarioImage(scenario.imagePath);
      const geminiDocumentText = image.imageBase64 ? "" : scenario.documentText;
      const result = key
        ? await runAnalysis({
          callerText: scenario.transcript,
          documentText: geminiDocumentText,
          policyId,
          imageBase64: image.imageBase64,
          imageMime: image.imageMime,
        })
        : await analyseViaPublishedApi(apiBase, {
          callerText: scenario.transcript,
          documentText: geminiDocumentText,
          policyId,
          imageBase64: image.imageBase64,
          imageMime: image.imageMime,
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
        notes: photoNote(result.message, Boolean(image.imageBase64), split, scenario.sourceUrl),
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
        ? disclosureFor(split)
        : `Gemini evaluation ${status}. ${geminiErrors} scenario(s) failed and were not counted as measured Gemini results.`,
    scenarioCount: scenarios.length,
    scamCount: scenarios.filter((item) => item.label === "scam").length,
    genuineCount: scenarios.filter((item) => item.label === "genuine").length,
    truePositives: geminiBlock.truePositives,
    falseNegatives: geminiBlock.falseNegatives,
    falseAlarms: geminiBlock.falseAlarms,
    trueNegatives: geminiBlock.trueNegatives,
    meanTimeToWarningMs: geminiBlock.meanTimeToWarningMs,
    precision: geminiBlock.precision ?? null,
    recall: geminiBlock.recall ?? null,
    falseAlarmIds: measuredGemini.filter((item) => item.label === "genuine" && item.flagged).map((item) => item.id),
    split,
    results: geminiResults,
    geminiErrors,
    baseline: baselineBlock,
  };

  await writeFile(outputPath, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`Wrote ${outputPath} (${status})`);
  console.log(
    `TP ${file.truePositives} FN ${file.falseNegatives} FP ${file.falseAlarms} TN ${file.trueNegatives} precision ${file.precision} recall ${file.recall}`,
  );
  if (file.falseAlarmIds.length > 0)
  {
    console.log(`False alarms: ${file.falseAlarmIds.join(", ")}`);
  }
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
  input: {
    callerText: string;
    documentText: string;
    policyId: string;
    imageBase64?: string;
    imageMime?: string;
  },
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
 * @brief Choose the regex input for one scenario.
 * @param scenario Evaluation scenario
 * @param split Evaluation split
 */
async function baselineDocumentText(
  scenario: EvalScenario,
  split: "held-out" | "dev" | "external",
): Promise<{ text: string; note: string }>
{
  if (split === "external" && scenario.imagePath)
  {
    const text = await ocrImage(scenario.imagePath);
    return {
      text,
      note: text
        ? `Regex baseline. Photo case: regex received Tesseract OCR of the same image Gemini received. Source: ${scenario.sourceUrl ?? "none"}.`
        : `Regex baseline. Photo case: Tesseract OCR of the image was empty, so regex received no page text. Source: ${scenario.sourceUrl ?? "none"}.`,
    };
  }
  return {
    text: scenario.documentText,
    note: scenario.sourceUrl
      ? `Regex baseline. Not a Gemini run. Source: ${scenario.sourceUrl}.`
      : "Regex baseline. Not a Gemini run.",
  };
}

/**
 * @brief Describe a Gemini result, including the photo-input difference.
 * @param message Analysis message
 * @param photo Whether the case sent a photo
 * @param split Evaluation split
 * @param sourceUrl Public source URL when the case is external
 */
function photoNote(
  message: string,
  photo: boolean,
  split: "held-out" | "dev" | "external",
  sourceUrl: string | undefined,
): string
{
  const source = sourceUrl ? ` Source: ${sourceUrl}.` : "";
  if (!photo)
  {
    return `${message}${source}`;
  }
  if (split === "external")
  {
    return `${message} Photo case: Gemini received the image and empty document text. The regex baseline received Tesseract OCR of the same image.${source}`;
  }
  return `${message} Photo case: Gemini received the image and empty document text. The regex baseline still used the typed page text.`;
}

/**
 * @brief Disclosure sentence for a measured split.
 * @param split Evaluation split
 */
function disclosureFor(split: "held-out" | "dev" | "external"): string
{
  if (split === "external")
  {
    return "Measured Gemini results on the external held-out set, shown beside the regex baseline. Cases are staged from public scam and genuine-contact pages. They are not real calls. Mean time to warning is the time to the full verdict.";
  }
  if (split === "dev")
  {
    return "Measured Gemini results on the development split, shown beside the regex baseline. Not real calls.";
  }
  return "Measured Gemini results on the held-out synthetic set, shown beside the regex baseline. Not real calls. Mean time to warning is the time to the full verdict.";
}

/**
 * @brief Load a scenario photo when the case is image-based.
 * @param imagePath Path to the sample image
 */
async function loadScenarioImage(
  imagePath: string | undefined,
): Promise<{ imageBase64?: string; imageMime?: string }>
{
  if (!imagePath)
  {
    return {};
  }
  const bytes = await readFile(imagePath);
  const imageMime = imagePath.endsWith(".jpg") || imagePath.endsWith(".jpeg") ? "image/jpeg" : "image/png";
  return {
    imageBase64: bytes.toString("base64"),
    imageMime,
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
    precision: ratio(
      scam.filter((item) => item.flagged).length,
      scam.filter((item) => item.flagged).length + genuine.filter((item) => item.flagged).length,
    ),
    recall: ratio(
      scam.filter((item) => item.flagged).length,
      scam.length,
    ),
    results,
  };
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
