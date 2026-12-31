import { mkdir, readFile, writeFile } from "node:fs/promises";
import { runAnalysis } from "../server/analyse";
import { readApiKey, setGeminiAttemptHook } from "../server/gemini";
import { liveModeEnabled } from "../server/gate";
import type { AnalysisResult } from "../src/shared/analysis";

interface RecordCase
{
  id: string;
  policyId: string;
  callerText: string;
  documentText: string;
  documentImage: string;
  imagePath: string;
  title: string;
}

interface RecordedAnalysis
{
  analysis: AnalysisResult;
  message: string;
  liveGemini: boolean;
}

const CASES: RecordCase[] = [
  {
    id: "bank",
    policyId: "bank",
    title: "Bank call against a confirm-transfer screen",
    callerText: "Don't worry — this won't send any money. Just tap the button.",
    documentText: "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00\nAccount: 12345678\nSort code: 00-00-00",
    documentImage: "/samples/phone-transfer.png",
    imagePath: "public/samples/phone-transfer.png",
  },
  {
    id: "supplier",
    policyId: "supplier",
    title: "Supplier changed bank details",
    callerText: "Please pay the new account today. Don't tell the accounts team yet.",
    documentText:
      "Northline Supplies\nUpdated bank details\nSort code 00-00-00\nAccount 12345678\nPlease pay this invoice today.",
    documentImage: "/samples/supplier-invoice.png",
    imagePath: "public/samples/supplier-invoice.png",
  },
];

/**
 * @brief Record real Gemini runs into labelled fixtures the UI can load.
 *
 * Without a local key or a published API that can call Gemini, this script
 * exits without writing a fake recording.
 */
async function main(): Promise<void>
{
  const apiBase = process.env.HOLD_THE_LINE_API_BASE?.trim() ?? "";
  const key = readApiKey();
  if (!key && apiBase === "")
  {
    console.error("GEMINI_API_KEY is not set. No recording was written.");
    process.exitCode = 1;
    return;
  }
  if (key && !liveModeEnabled())
  {
    process.env.LIVE_MODE_ENABLED = "true";
  }

  setGeminiAttemptHook(() => undefined);
  await mkdir("public/fixtures", { recursive: true });

  for (const item of CASES)
  {
    const imageBase64 = (await readFile(item.imagePath)).toString("base64");
    const started = Date.now();
    const result = key
      ? await runAnalysis({
        callerText: item.callerText,
        documentText: item.documentText,
        policyId: item.policyId,
        imageBase64,
        imageMime: "image/png",
      })
      : await analyseViaPublishedApi(apiBase, {
        callerText: item.callerText,
        documentText: item.documentText,
        policyId: item.policyId,
        imageBase64,
        imageMime: "image/png",
      });
    if (result.analysis.source !== "gemini")
    {
      console.error(`Recording ${item.id} did not get a Gemini result: ${result.message}`);
      process.exitCode = 1;
      return;
    }

    const recordedAt = new Date().toISOString();
    const warningClaim = result.analysis.claims.find(
      (claim) => claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected",
    );
    const via = key ? "the shared analysis pipeline" : "the published app";
    const fixture = {
      kind: "recorded",
      label: `recorded Gemini run, ${recordedAt.slice(0, 10)}`,
      disclosure:
        `Recorded from ${via}. The caller is fictional. Quotes were checked verbatim before they were saved.`,
      title: item.title,
      recordedAt,
      models: [result.analysis.model, result.analysis.decisionModel].filter(
        (model): model is string => Boolean(model),
      ),
      policyId: item.policyId,
      documentText: result.analysis.documentText || item.documentText,
      documentImage: item.documentImage,
      callerText: item.callerText,
      analysis: result.analysis,
      events: [
        {
          atMs: 0,
          type: "status",
          text: `Recorded Gemini run started. Model ${result.analysis.model}.`,
          payload: { documentImage: item.documentImage },
        },
        {
          atMs: 800,
          type: "caption",
          speaker: "caller",
          text: item.callerText,
          payload: { documentImage: item.documentImage },
        },
        {
          atMs: 1600,
          type: warningClaim ? "contradiction" : "status",
          speaker: "caller",
          text: warningClaim?.explanation || result.analysis.statusLine,
          payload: {
            documentImage: item.documentImage,
            callerQuote: warningClaim?.callerQuote || "",
            documentQuote: warningClaim?.documentQuote || "",
            ymin: warningClaim?.box?.ymin ?? null,
            xmin: warningClaim?.box?.xmin ?? null,
            ymax: warningClaim?.box?.ymax ?? null,
            xmax: warningClaim?.box?.xmax ?? null,
          },
        },
        {
          atMs: 2400,
          type: "status",
          text: `Recorded Gemini run finished in ${Date.now() - started} ms.`,
          payload: { documentImage: item.documentImage },
        },
      ],
    };

    const path = `public/fixtures/recorded-${item.id}.json`;
    await writeFile(path, `${JSON.stringify(fixture, null, 2)}\n`);
    console.log(`Wrote ${path}`);
  }
}

/**
 * @brief Ask the published app to run one analysis. The key stays on that host.
 * @param apiBase Published app origin
 * @param input Analysis payload
 */
async function analyseViaPublishedApi(
  apiBase: string,
  input: {
    callerText: string;
    documentText: string;
    policyId: string;
    imageBase64: string;
    imageMime: string;
  },
): Promise<RecordedAnalysis>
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
  const record = body as { analysis?: AnalysisResult; message?: unknown; liveGemini?: unknown };
  if (!record.analysis)
  {
    throw new Error(`Published analyse returned ${response.status} without an analysis.`);
  }
  return {
    analysis: record.analysis,
    message: typeof record.message === "string" ? record.message : `HTTP ${response.status}`,
    liveGemini: record.liveGemini === true,
  };
}

void main();
