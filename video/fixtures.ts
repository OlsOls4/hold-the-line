import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FixtureKind, FixtureStatus, ResolvedCopy } from "./types";

const ROOT = join(import.meta.dirname, "..");

interface FixtureFile
{
  kind?: unknown;
  label?: unknown;
  recordedAt?: unknown;
}

interface EvalFile
{
  status?: unknown;
  truePositives?: unknown;
  falseNegatives?: unknown;
  falseAlarms?: unknown;
  trueNegatives?: unknown;
  scamCount?: unknown;
  genuineCount?: unknown;
  disclosure?: unknown;
}

interface LocalEvalFile
{
  truePositives?: unknown;
  falseNegatives?: unknown;
  falseAlarms?: unknown;
  trueNegatives?: unknown;
  scamCount?: unknown;
  genuineCount?: unknown;
}

/**
 * @brief Read whether the bank and supplier replays are placeholders or recorded Gemini runs.
 */
export async function readFixtureStatus(): Promise<FixtureStatus>
{
  const bank = await readReplayFixture("bank");
  const supplier = await readReplayFixture("supplier");
  const placeholder = bank.kind !== "recorded" || supplier.kind !== "recorded";
  return {
    bankKind: bank.kind,
    supplierKind: supplier.kind,
    placeholder,
    bankLabel: bank.label,
    supplierLabel: supplier.label,
    recordedAt: bank.recordedAt ?? supplier.recordedAt,
  };
}

/**
 * @brief Build on-screen labels and captions from the fixtures that actually exist.
 * @param fixtures Replay fixture status
 * @param liveAvailable Whether the running server can call Gemini
 */
export async function resolveCopy(fixtures: FixtureStatus, liveAvailable: boolean): Promise<ResolvedCopy>
{
  const evalCaption = await readEvalCaption();
  const replaySource = fixtures.bankKind === "recorded"
    ? fixtures.bankLabel
    : "Placeholder replay — no Gemini call";
  const supplierSource = fixtures.supplierKind === "recorded"
    ? fixtures.supplierLabel
    : "Placeholder replay — no Gemini call";
  const challengeSource = liveAvailable
    ? "Live Gemini — staged caller"
    : "Typed check — local rules, no Gemini call";
  const endSubtitle = fixtures.placeholder
    ? "github.com/OlsOls4/hold-the-line · placeholder draft"
    : "github.com/OlsOls4/hold-the-line";
  return {
    placeholder: fixtures.placeholder,
    replaySource,
    supplierSource,
    challengeSource,
    evalCaption,
    endSubtitle,
  };
}

/**
 * @brief Replace caption tokens with the labels for this run.
 * @param text Caption or card text
 * @param copy Resolved labels
 * @param sceneSource Scene source kind
 */
export function fillTokens(text: string, copy: ResolvedCopy, sceneSource: string): string
{
  const source = sceneSource === "replay" ? copy.replaySource : copy.challengeSource;
  return text
    .replaceAll("{{evalCaption}}", copy.evalCaption)
    .replaceAll("{{endSubtitle}}", copy.endSubtitle)
    .replaceAll("{{replaySource}}", copy.replaySource)
    .replaceAll("{{challengeSource}}", copy.challengeSource)
    .replaceAll("{{source}}", source);
}

/**
 * @brief Load one replay fixture, preferring a recorded Gemini run when it is valid.
 * @param kind Bank or supplier
 */
async function readReplayFixture(kind: "bank" | "supplier"): Promise<{
  kind: FixtureKind;
  label: string;
  recordedAt: string | null;
}>
{
  const recordedName = kind === "supplier" ? "recorded-supplier.json" : "recorded-bank.json";
  const placeholderName = kind === "supplier" ? "replay-supplier.json" : "replay-demo.json";
  const recorded = await readJson(join(ROOT, "public", "fixtures", recordedName));
  if (recorded && recorded.kind === "recorded" && typeof recorded.label === "string")
  {
    return {
      kind: "recorded",
      label: recorded.label,
      recordedAt: typeof recorded.recordedAt === "string" ? recorded.recordedAt : null,
    };
  }
  const placeholder = await readJson(join(ROOT, "public", "fixtures", placeholderName));
  const label = placeholder && typeof placeholder.label === "string"
    ? placeholder.label
    : "PLACEHOLDER fixture — not real Gemini output";
  return { kind: "placeholder", label, recordedAt: null };
}

/**
 * @brief Build the evaluation caption from the files the page itself shows.
 */
async function readEvalCaption(): Promise<string>
{
  const local = await readJson(join(ROOT, "public", "fixtures", "eval-local-results.json")) as LocalEvalFile | null;
  const gemini = await readJson(join(ROOT, "public", "fixtures", "eval-results.json")) as EvalFile | null;
  const localLine = local
    ? `Regex baseline: ${numberOrDash(local.truePositives)} of ${numberOrDash(local.scamCount)} scam cases flagged, ${numberOrDash(local.falseAlarms)} false alarms. Miss reported, not tuned away.`
    : "Regex baseline numbers are on the evaluation panel.";
  if (!gemini || gemini.status === "not_yet_run")
  {
    return "Regex baseline missed hard-date-mismatch. Gemini evaluation has not been run.";
  }
  if (gemini.status !== "measured" && gemini.status !== "partial")
  {
    return `${localLine} Gemini evaluation ${String(gemini.status)}.`;
  }
  return `${localLine} Gemini: ${numberOrDash(gemini.truePositives)} true positives, ${numberOrDash(gemini.falseNegatives)} misses, ${numberOrDash(gemini.falseAlarms)} false alarms. Synthetic set, not real calls.`;
}

/**
 * @brief Read a JSON object if the file exists.
 * @param path File path
 */
async function readJson(path: string): Promise<Record<string, unknown> | null>
{
  try
  {
    const raw = await readFile(path, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object")
    {
      return null;
    }
    return parsed as Record<string, unknown>;
  }
  catch
  {
    return null;
  }
}

/**
 * @brief Format a numeric field, or a dash when it is missing.
 * @param value Unknown JSON value
 */
function numberOrDash(value: unknown): string
{
  return typeof value === "number" ? String(value) : "—";
}
