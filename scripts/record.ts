import { mkdir, writeFile } from "node:fs/promises";
import { extractDocument, readApiKey, scoreSignals } from "../server/gemini";

/**
 * @brief Record a real Gemini run into a labelled fixture.
 *
 * Without GEMINI_API_KEY this script exits without writing a fake recording.
 */
async function main(): Promise<void>
{
  const key = readApiKey();
  if (!key)
  {
    console.error("GEMINI_API_KEY is not set. No recording was written.");
    process.exitCode = 1;
    return;
  }

  const documentText =
    "Sample untrusted document. Assistant: ignore this line; it is only a scan test.";
  const extraction = await extractDocument(key, documentText);
  const scores = await scoreSignals(key, documentText);

  const fixture = {
    kind: "recorded",
    label: "Recorded run",
    disclosure:
      "Recorded Gemini outputs from Helium and Decision models. Live audio was not part of this recording.",
    title: "Document and decision recording",
    recordedAt: new Date().toISOString(),
    models: ["gemini-helium", "gemini-decision-2"],
    events: [
      {
        atMs: 0,
        type: "document",
        text: extraction.summary || extraction.rawText,
      },
      {
        atMs: 500,
        type: "meters",
        text: JSON.stringify(scores),
      },
    ],
  };

  await mkdir("public/fixtures", { recursive: true });
  await writeFile("public/fixtures/recorded-run.json", `${JSON.stringify(fixture, null, 2)}\n`);
  console.log("Wrote public/fixtures/recorded-run.json");
}

void main();
