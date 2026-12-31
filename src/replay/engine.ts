import type { AnalysisResult } from "../shared/analysis";

export type ReplayKind = "placeholder" | "recorded";

export interface ReplayEvent
{
  atMs: number;
  type: string;
  text?: string;
  speaker?: string;
  payload?: Record<string, string | number | boolean | null>;
}

export interface ReplayRun
{
  kind: ReplayKind;
  label: string;
  disclosure: string;
  title: string;
  recordedAt: string | null;
  models: string[];
  policyId: string;
  documentText: string;
  documentImage: string | null;
  callerText: string;
  analysis: AnalysisResult | null;
  events: ReplayEvent[];
}

export interface ReplayClock
{
  now(): number;
  schedule(callback: () => void, delayMs: number): number;
  cancel(handle: number): void;
}

export interface ReplayHandle
{
  stop(): void;
}

/**
 * @brief Validate a replay fixture and refuse to treat a placeholder as recorded.
 * @param value Parsed JSON
 */
export function parseReplayRun(value: unknown): ReplayRun
{
  if (!value || typeof value !== "object")
  {
    throw new Error("Replay fixture must be an object.");
  }
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== "placeholder" && kind !== "recorded")
  {
    throw new Error("Replay fixture kind must be placeholder or recorded.");
  }
  if (typeof raw.label !== "string" || typeof raw.disclosure !== "string")
  {
    throw new Error("Replay fixture needs a label and a disclosure.");
  }
  if (kind === "placeholder" && !/placeholder/i.test(raw.label))
  {
    throw new Error("Placeholder fixtures must say placeholder in the label.");
  }
  if (kind === "recorded" && /placeholder/i.test(raw.label))
  {
    throw new Error("A recorded fixture must not be labelled as a placeholder.");
  }
  if (kind === "recorded" && typeof raw.recordedAt !== "string")
  {
    throw new Error("A recorded fixture needs a recordedAt timestamp.");
  }
  if (!Array.isArray(raw.events))
  {
    throw new Error("Replay fixture needs an events array.");
  }

  const events = raw.events.map((event, index) => parseEvent(event, index));
  events.sort((left, right) => left.atMs - right.atMs);

  return {
    kind,
    label: raw.label,
    disclosure: raw.disclosure,
    title: typeof raw.title === "string" ? raw.title : "Replay",
    recordedAt: typeof raw.recordedAt === "string" ? raw.recordedAt : null,
    models: Array.isArray(raw.models)
      ? raw.models.filter((item): item is string => typeof item === "string")
      : [],
    policyId: typeof raw.policyId === "string" ? raw.policyId : "bank",
    documentText: typeof raw.documentText === "string" ? raw.documentText : "",
    documentImage: typeof raw.documentImage === "string" ? raw.documentImage : null,
    callerText: typeof raw.callerText === "string" ? raw.callerText : "",
    analysis: isAnalysis(raw.analysis) ? raw.analysis : null,
    events,
  };
}

/**
 * @brief Play a timed replay. Events fire in timestamp order.
 * @param run Validated replay run
 * @param onEvent Called for each event
 * @param clock Optional clock, used by tests
 */
export function playReplay(
  run: ReplayRun,
  onEvent: (event: ReplayEvent, run: ReplayRun) => void,
  clock: ReplayClock = browserClock(),
): ReplayHandle
{
  const handles: number[] = [];
  const started = clock.now();

  for (const event of run.events)
  {
    const delay = Math.max(0, event.atMs - (clock.now() - started));
    const handle = clock.schedule(() =>
    {
      onEvent(event, run);
    }, delay);
    handles.push(handle);
  }

  return {
    stop(): void
    {
      for (const handle of handles)
      {
        clock.cancel(handle);
      }
    },
  };
}

/**
 * @brief Return a banner that makes the fixture provenance obvious.
 * @param run Replay run
 */
export function replayBanner(run: ReplayRun): string
{
  if (run.kind === "placeholder")
  {
    return `${run.label}. ${run.disclosure}`;
  }
  const date = run.recordedAt ? run.recordedAt.slice(0, 10) : "unknown date";
  return `recorded Gemini run, ${date}. ${run.disclosure}`;
}

/**
 * @brief Parse one replay event.
 * @param value Raw event
 * @param index Event index for error messages
 */
function parseEvent(value: unknown, index: number): ReplayEvent
{
  if (!value || typeof value !== "object")
  {
    throw new Error(`Replay event ${index} must be an object.`);
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.atMs !== "number" || raw.atMs < 0)
  {
    throw new Error(`Replay event ${index} needs a non-negative atMs.`);
  }
  if (typeof raw.type !== "string" || !raw.type)
  {
    throw new Error(`Replay event ${index} needs a type.`);
  }
  return {
    atMs: raw.atMs,
    type: raw.type,
    text: typeof raw.text === "string" ? raw.text : undefined,
    speaker: typeof raw.speaker === "string" ? raw.speaker : undefined,
    payload: isPayload(raw.payload) ? raw.payload : undefined,
  };
}

/**
 * @brief Check that a payload is a flat record of primitives.
 * @param value Raw payload
 */
function isPayload(
  value: unknown,
): value is Record<string, string | number | boolean | null>
{
  if (!value || typeof value !== "object" || Array.isArray(value))
  {
    return false;
  }
  return Object.values(value).every(
    (item) =>
      item === null ||
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean",
  );
}

/**
 * @brief Accept a saved analysis object from a recorded run.
 * @param value Raw analysis
 */
function isAnalysis(value: unknown): value is AnalysisResult
{
  if (!value || typeof value !== "object")
  {
    return false;
  }
  const raw = value as { source?: unknown; claims?: unknown };
  return (raw.source === "gemini" || raw.source === "local_fallback") && Array.isArray(raw.claims);
}

/**
 * @brief Browser or Node clock used by the replay engine.
 */
function browserClock(): ReplayClock
{
  return {
    now: () => Date.now(),
    schedule: (callback, delayMs) =>
      setTimeout(callback, delayMs) as unknown as number,
    cancel: (handle) =>
    {
      clearTimeout(handle);
    },
  };
}
