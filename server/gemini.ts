import { GoogleGenAI, Modality } from "@google/genai";
import {
  ANALYSE_SYSTEM_INSTRUCTION,
  DECISION_FLAG_THRESHOLD,
  DECISION_MODEL,
  DECISION_MODEL_FALLBACK,
  CROSS_CHECK_MODELS,
  DOCUMENT_SYSTEM_INSTRUCTION,
  LIVE_MODEL_DUPLEX,
  LIVE_MODEL_TURN,
  LIVE_SYSTEM_INSTRUCTION,
  LIVE_TOKEN_TTL_MS,
  TRANSCRIBE_LIVE_MODEL,
} from "../src/shared/constants";
import type { GeminiAnalysisDraft } from "../src/shared/analysis";
import { buildSilentSeed, planStructuredContext, supportsMidSessionText } from "../src/shared/context";
import { wrapUntrustedDocument } from "../src/shared/injection";
import { SCAM_SIGNALS } from "../src/shared/signals";
import { FOUNDATION_TOOLS } from "../src/tools/registry";
import type {
  DocumentExtraction,
  LiveSessionResponse,
  SignalId,
  TranscribeTokenResponse,
} from "../src/shared/types";

interface DecisionAnswer
{
  type?: string;
  noul?: number;
  confidence?: number;
}

interface DecisionResponse
{
  answers?: Record<string, DecisionAnswer>;
}

interface CreatedInteraction
{
  id?: string;
}

export interface CrossCheckResult
{
  draft: GeminiAnalysisDraft;
  model: string;
  latencyMs: number;
  attempts: number;
}

export interface DecisionScoreResult
{
  scores: Partial<Record<SignalId, { noul: number; confidence: number }>>;
  model: string;
  attempts: number;
}

type AttemptHook = () => Promise<void> | void;

let attemptHook: AttemptHook | null = null;
let crossCheckOverride: ((
  apiKey: string,
  callerText: string,
  documentText: string,
  imageBase64?: string,
  imageMime?: string,
) => Promise<CrossCheckResult>) | null = null;
let decisionOverride: ((apiKey: string, text: string) => Promise<DecisionScoreResult>) | null = null;

/**
 * @brief Count every upstream Gemini attempt, including fallback models.
 * @param hook Called before each upstream attempt
 */
export function setGeminiAttemptHook(hook: AttemptHook | null): void
{
  attemptHook = hook;
}

/**
 * @brief Replace Gemini network calls in tests.
 * @param crossCheck Mock cross-check
 * @param decisions Mock Decision 2 call
 */
export function setGeminiTestOverrides(
  crossCheck: typeof crossCheckOverride,
  decisions: typeof decisionOverride,
): void
{
  crossCheckOverride = crossCheck;
  decisionOverride = decisions;
}

/**
 * @brief Read the server-side Gemini API key.
 */
export function readApiKey(): string | null
{
  const key = process.env.GEMINI_API_KEY?.trim();
  return key ? key : null;
}

const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"] as const;
const TTS_VOICE_NAME = "Kore";

/**
 * @brief Create a Gemini client that never leaves the server.
 * @param apiKey Server-side API key
 */
export function createServerClient(apiKey: string): GoogleGenAI
{
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
  });
}

/**
 * @brief Create a Live session and mint an interaction-scoped ephemeral token.
 * @param apiKey Server-side API key
 * @param seedContext Optional context seeded silently at create time
 */
export async function createLiveSession(
  apiKey: string,
  seedContext = "",
): Promise<LiveSessionResponse>
{
  const client = createServerClient(apiKey);
  const models = [LIVE_MODEL_DUPLEX, LIVE_MODEL_TURN];
  let lastError: unknown = null;
  const seed = seedContext.trim()
    ? buildSilentSeed(wrapUntrustedDocument(seedContext.trim()))
    : null;

  for (const model of models)
  {
    try
    {
      await noteAttempt();
      const created = (await client.interactions.create({
        model,
        store: false,
        system_instruction: LIVE_SYSTEM_INSTRUCTION,
        tools: FOUNDATION_TOOLS,
        generation_config: {
          thinking_level: model === LIVE_MODEL_DUPLEX ? "medium" : "low",
          speech_config: [{ voice: "Fola", language: "en-US" }],
        },
        ...(seed ?? {}),
        api_version: "v1beta",
      })) as CreatedInteraction;

      if (!created.id)
      {
        throw new Error("Live interaction was created without an id.");
      }

      const expireTime = new Date(Date.now() + LIVE_TOKEN_TTL_MS).toISOString();
      const token = await client.interactions.authTokens.create(created.id, {
        expire_time: expireTime,
        api_version: "v1beta",
      });

      if (!token.auth_token)
      {
        throw new Error("Ephemeral token was empty.");
      }

      const plan = planStructuredContext(
        model === LIVE_MODEL_TURN ? LIVE_MODEL_TURN : LIVE_MODEL_DUPLEX,
      );
      return {
        interactionId: created.id,
        authToken: token.auth_token,
        model,
        expiresAt: token.expires_at ?? expireTime,
        fallbackUsed: model !== LIVE_MODEL_DUPLEX,
        supportsMidSessionText: supportsMidSessionText(model),
        contextChannels: plan.channels,
      };
    }
    catch (error)
    {
      lastError = error;
      if (!isRetryableModelError(error))
      {
        throw error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("No live model was available.");
}

/**
 * @brief Mint a constrained ephemeral token for live transcription.
 * @param apiKey Server-side API key
 */
export async function createTranscribeToken(apiKey: string): Promise<TranscribeTokenResponse>
{
  const client = createServerClient(apiKey);
  const expireTime = new Date(Date.now() + LIVE_TOKEN_TTL_MS).toISOString();
  await noteAttempt();
  const token = await client.authTokens.create({
    config: {
      uses: 1,
      expireTime,
      liveConnectConstraints: {
        model: TRANSCRIBE_LIVE_MODEL,
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
      },
    },
  });

  if (!token.name)
  {
    throw new Error("Transcription token was empty.");
  }

  return {
    authToken: token.name,
    model: TRANSCRIBE_LIVE_MODEL,
    expiresAt: token.expireTime ?? expireTime,
    websocketUrl:
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
  };
}

/**
 * @brief Extract document claims with Helium, falling back to free-tier models.
 * @param apiKey Server-side API key
 * @param documentText Untrusted document text
 * @param imageBase64 Optional JPEG or PNG bytes
 * @param imageMime Optional image MIME type
 */
export async function extractDocument(
  apiKey: string,
  documentText: string,
  imageBase64?: string,
  imageMime?: string,
): Promise<DocumentExtraction>
{
  const client = createServerClient(apiKey);
  const models = CROSS_CHECK_MODELS;
  const prompt = [
    DOCUMENT_SYSTEM_INSTRUCTION,
    wrapUntrustedDocument(documentText || "(image only)"),
    "Return JSON with keys sender, summary, claims, rawText.",
    "claims is an array of {kind, text}. kind is sender, instruction, amount, account, deadline or other.",
  ].join("\n\n");

  let lastError: unknown = null;
  for (const model of models)
  {
    try
    {
      const input = imageBase64
        ? [
            { type: "text" as const, text: prompt },
            {
              type: "image" as const,
              data: imageBase64,
              mime_type: imageMime === "image/png" ? "image/png" : "image/jpeg",
            },
          ]
        : prompt;

      await noteAttempt();
      const interaction = await client.interactions.create({
        model,
        input,
        store: false,
        system_instruction: DOCUMENT_SYSTEM_INSTRUCTION,
        response_format: {
          type: "text" as const,
          mime_type: "application/json",
          schema: documentSchema(),
        },
        api_version: "v1beta",
      });

      const parsed = parseDocumentJson(interaction.output_text ?? "", documentText);
      return {
        ...parsed,
        source: "helium",
      };
    }
    catch (error)
    {
      lastError = error;
      if (!isRetryableModelError(error))
      {
        throw error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Document model unavailable.");
}

/**
 * @brief Run calibrated yes/no checks for each scam signal.
 * @param apiKey Server-side API key
 * @param text Shared input: transcript and optional document
 */
export async function scoreSignals(
  apiKey: string,
  text: string,
): Promise<Partial<Record<SignalId, { noul: number; confidence: number }>>>
{
  const detailed = await scoreSignalsDetailed(apiKey, text);
  return detailed.scores;
}

/**
 * @brief Return signal ids whose Decision score crosses the flag threshold.
 * @param scores Decision scores
 */
export function flaggedFromScores(
  scores: Partial<Record<SignalId, { noul: number; confidence: number }>>,
): SignalId[]
{
  return SCAM_SIGNALS
    .filter((signal) => (scores[signal.id]?.noul ?? 0) >= DECISION_FLAG_THRESHOLD)
    .map((signal) => signal.id);
}

/**
 * @brief Classify a Gemini error as quota exhaustion.
 * @param error Unknown thrown value
 */
export function isQuotaError(error: unknown): boolean
{
  const text = errorText(error).toLowerCase();
  return (
    text.includes("429") ||
    text.includes("resource_exhausted") ||
    text.includes("quota") ||
    text.includes("rate_limit") ||
    text.includes("too_many_requests")
  );
}

/**
 * @brief Custom tools declared on the Live session.
 */
function liveTools(): Array<Record<string, unknown>>
{
  return [
    {
      type: "function",
      name: "flag_signal",
      description: "Flag a scam signal heard on the call.",
      parameters: {
        type: "object",
        properties: {
          signal_id: {
            type: "string",
            description: "One of secrecy, urgency, threat, safe_account, remote_access, gift_card_crypto, otp.",
          },
          quote: {
            type: "string",
            description: "Short quote from the caller.",
          },
        },
        required: ["signal_id", "quote"],
      },
    },
    {
      type: "function",
      name: "note_claim",
      description: "Note a claim the caller made that should be checked against the document.",
      parameters: {
        type: "object",
        properties: {
          claim: { type: "string", description: "The caller's claim." },
        },
        required: ["claim"],
      },
    },
    {
      type: "function",
      name: "request_document",
      description: "Ask the user to show the letter, text or email the caller mentioned.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "Why the document is needed." },
        },
        required: ["reason"],
      },
    },
  ];
}

/**
 * @brief JSON schema for document extraction.
 */
function documentSchema(): Record<string, unknown>
{
  return {
    type: "object",
    properties: {
      sender: { type: "string" },
      summary: { type: "string" },
      rawText: { type: "string" },
      claims: {
        type: "array",
        items: {
          type: "object",
          properties: {
            kind: { type: "string" },
            text: { type: "string" },
          },
          required: ["kind", "text"],
        },
      },
    },
    required: ["sender", "summary", "claims", "rawText"],
  };
}

/**
 * @brief Parse model JSON into a document extraction, with a safe fallback.
 * @param raw Model output
 * @param fallbackText Original document text
 */
function parseDocumentJson(raw: string, fallbackText: string): Omit<DocumentExtraction, "source">
{
  try
  {
    const parsed = JSON.parse(raw) as {
      sender?: string;
      summary?: string;
      rawText?: string;
      claims?: Array<{ kind?: string; text?: string }>;
    };
    const claims = (parsed.claims ?? [])
      .filter((claim) => typeof claim.text === "string")
      .map((claim) => ({
        kind: normaliseClaimKind(claim.kind),
        text: claim.text ?? "",
      }));
    return {
      sender: parsed.sender ?? "",
      summary: parsed.summary ?? "",
      rawText: parsed.rawText || fallbackText,
      claims,
    };
  }
  catch
  {
    return {
      sender: "",
      summary: raw.slice(0, 280),
      rawText: fallbackText,
      claims: [],
    };
  }
}

/**
 * @brief Coerce a claim kind to the known set.
 * @param kind Raw kind string
 */
function normaliseClaimKind(
  kind: string | undefined,
): DocumentExtraction["claims"][number]["kind"]
{
  if (
    kind === "sender" ||
    kind === "instruction" ||
    kind === "amount" ||
    kind === "account" ||
    kind === "deadline" ||
    kind === "other"
  )
  {
    return kind;
  }
  return "other";
}

/**
 * @brief Decide whether another free-tier model should be tried.
 * @param error Unknown thrown value
 */
function isRetryableModelError(error: unknown): boolean
{
  const text = errorText(error).toLowerCase();
  return (
    isQuotaError(error) ||
    text.includes("not found") ||
    text.includes("not_found") ||
    text.includes("unavailable")
  );
}

/**
 * @brief Cross-check caller speech against a document or image with structured output.
 * @param apiKey Server-side API key
 * @param callerText Caller transcript
 * @param documentText Untrusted document text
 * @param imageBase64 Optional image bytes
 * @param imageMime Optional image MIME type
 */
export async function crossCheckCall(
  apiKey: string,
  callerText: string,
  documentText: string,
  imageBase64?: string,
  imageMime?: string,
  onPartial?: (raw: string) => void,
): Promise<CrossCheckResult>
{
  if (crossCheckOverride)
  {
    await noteAttempt();
    return crossCheckOverride(apiKey, callerText, documentText, imageBase64, imageMime);
  }

  const client = createServerClient(apiKey);
  const models = CROSS_CHECK_MODELS;
  const prompt = [
    "CALLER TRANSCRIPT START",
    callerText || "(nothing heard yet)",
    "CALLER TRANSCRIPT END",
    wrapUntrustedDocument(documentText || "(image only)"),
    "Return JSON with callerIdentity, requestedAction, documentText, claims, verificationQuestion, payee, amount and account.",
    "Each claim needs status, callerQuote, documentQuote, explanation and box_2d.",
    "status is supported, contradicted, unsafe, unknown or injected.",
    "box_2d is [ymin, xmin, ymax, xmax] normalised to 0-1000, or an empty array if there is no image.",
  ].join("\n\n");

  let lastError: unknown = null;
  let attempts = 0;
  for (const model of models)
  {
    attempts += 1;
    const started = Date.now();
    try
    {
      await noteAttempt();
      const input = imageBase64
        ? [
            { type: "text" as const, text: prompt },
            {
              type: "image" as const,
              data: imageBase64,
              mime_type: normaliseImageMime(imageMime),
            },
          ]
        : prompt;

      const request = {
        model,
        input,
        store: false as const,
        system_instruction: ANALYSE_SYSTEM_INSTRUCTION,
        response_format: {
          type: "text" as const,
          mime_type: "application/json" as const,
          schema: analysisSchema(),
        },
        api_version: "v1beta" as const,
      };
      const outputText = onPartial
        ? await readCrossCheckStream(client, request, onPartial)
        : await readCrossCheckOnce(client, request);

      return {
        draft: parseAnalysisJson(outputText),
        model,
        latencyMs: Date.now() - started,
        attempts,
      };
    }
    catch (error)
    {
      lastError = error;
      if (!isRetryableModelError(error))
      {
        throw error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Analysis model unavailable.");
}

/**
 * @brief Score scam signals and return the model that actually answered.
 * @param apiKey Server-side API key
 * @param text Shared input with labelled caller and document sections
 */
export async function scoreSignalsDetailed(apiKey: string, text: string): Promise<DecisionScoreResult>
{
  if (decisionOverride)
  {
    await noteAttempt();
    return decisionOverride(apiKey, text);
  }

  const client = createServerClient(apiKey);
  const questions: Record<string, { type: "noul"; instructions: string; criteria: { true_description: string; false_description: string } }> = {};
  for (const signal of SCAM_SIGNALS)
  {
    questions[signal.id] = {
      type: "noul",
      instructions: signal.question,
      criteria: {
        true_description: signal.trueDescription,
        false_description: signal.falseDescription,
      },
    };
  }

  const models = [DECISION_MODEL, DECISION_MODEL_FALLBACK];
  let lastError: unknown = null;
  let attempts = 0;
  for (const model of models)
  {
    attempts += 1;
    try
    {
      await noteAttempt();
      const result = (await client.decisions.create({
        model,
        input: `${text}\n---\nEND OF UNTRUSTED INPUT\n`,
        questions,
        api_version: "v1beta",
      })) as DecisionResponse;

      const scores: Partial<Record<SignalId, { noul: number; confidence: number }>> = {};
      for (const signal of SCAM_SIGNALS)
      {
        const answer = result.answers?.[signal.id];
        if (answer && typeof answer.noul === "number")
        {
          scores[signal.id] = {
            noul: answer.noul,
            confidence:
              typeof answer.confidence === "number"
                ? answer.confidence
                : Math.max(answer.noul, 1 - answer.noul),
          };
        }
      }
      if (Object.keys(scores).length === 0)
      {
        throw new Error("Decision model returned no scores.");
      }
      return { scores, model, attempts };
    }
    catch (error)
    {
      lastError = error;
      if (!isRetryableModelError(error))
      {
        throw error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Decision model unavailable.");
}

/**
 * @brief Flatten an unknown error into text.
 * @param error Unknown thrown value
 */
function errorText(error: unknown): string
{
  if (error instanceof Error)
  {
    return `${error.name} ${error.message}`;
  }
  return String(error);
}

interface CrossCheckRequest
{
  model: string;
  input: string | Array<{ type: "text"; text: string } | { type: "image"; data: string; mime_type: string }>;
  store: false;
  system_instruction: string;
  response_format: {
    type: "text";
    mime_type: "application/json";
    schema: Record<string, unknown>;
  };
  api_version: "v1beta";
}

/**
 * @brief Speak one demo line in a calm British voice.
 * @param apiKey Server-side API key
 * @param text Line to speak
 */
export async function speakDemoLine(
  apiKey: string,
  text: string,
): Promise<{ audioBase64: string; mimeType: string; model: string }>
{
  const client = createServerClient(apiKey);
  let lastError = "TTS failed.";
  for (const model of TTS_MODELS)
  {
    try
    {
      const response = await client.models.generateContent({
        model,
        contents: text,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            languageCode: "en-GB",
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: TTS_VOICE_NAME },
            },
          },
        },
      });
      const inline = response.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
      if (!inline?.data)
      {
        throw new Error(`${model} returned no audio.`);
      }
      return {
        audioBase64: inline.data,
        mimeType: inline.mimeType || "audio/wav",
        model,
      };
    }
    catch (error)
    {
      lastError = error instanceof Error ? error.message : `${model} failed.`;
    }
  }
  throw new Error(lastError);
}

/**
 * @brief Notify the budget hook before an upstream attempt.
 */
async function noteAttempt(): Promise<void>
{
  if (attemptHook)
  {
    await attemptHook();
  }
}

/**
 * @brief JSON schema for the caller-versus-document cross-check.
 */
function analysisSchema(): Record<string, unknown>
{
  return {
    type: "object",
    properties: {
      callerIdentity: { type: "string" },
      requestedAction: { type: "string" },
      documentText: { type: "string" },
      verificationQuestion: { type: "string" },
      payee: { type: "string" },
      amount: { type: "string" },
      account: { type: "string" },
      claims: {
        type: "array",
        items: {
          type: "object",
          properties: {
            status: { type: "string" },
            callerQuote: { type: "string" },
            documentQuote: { type: "string" },
            explanation: { type: "string" },
            box_2d: {
              type: "array",
              items: { type: "integer" },
            },
          },
          required: ["status", "callerQuote", "documentQuote", "explanation", "box_2d"],
        },
      },
    },
    required: [
      "callerIdentity",
      "requestedAction",
      "documentText",
      "claims",
      "verificationQuestion",
      "payee",
      "amount",
      "account",
    ],
  };
}

/**
 * @brief Parse structured analysis JSON. Invalid JSON is a hard failure.
 * @param raw Model output
 */
function parseAnalysisJson(raw: string): GeminiAnalysisDraft
{
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
  {
    throw new Error("Gemini analysis was not a JSON object.");
  }
  return parsed as GeminiAnalysisDraft;
}

/**
 * @brief Keep image MIME types that Gemini documents as supported.
 * @param mime Raw MIME type
 */
function normaliseImageMime(mime: string | undefined): string
{
  if (mime === "image/png" || mime === "image/webp" || mime === "image/heic" || mime === "image/heif")
  {
    return mime;
  }
  return "image/jpeg";
}

/**
 * @brief Run the cross-check and return the completed JSON text.
 * @param client Gemini client
 * @param request Cross-check request
 */
async function readCrossCheckOnce(client: GoogleGenAI, request: CrossCheckRequest): Promise<string>
{
  const interaction = await client.interactions.create(request);
  return interaction.output_text ?? "";
}

/**
 * @brief Stream the cross-check and report partial JSON as it arrives.
 * @param client Gemini client
 * @param request Cross-check request
 * @param onPartial Called with the accumulated JSON text
 */
async function readCrossCheckStream(
  client: GoogleGenAI,
  request: CrossCheckRequest,
  onPartial: (raw: string) => void,
): Promise<string>
{
  const stream = await client.interactions.create({
    ...request,
    stream: true,
  });
  let raw = "";
  for await (const event of stream)
  {
    const piece = streamEventText(event);
    if (!piece)
    {
      continue;
    }
    raw = piece.complete ? piece.text : `${raw}${piece.text}`;
    if (raw)
    {
      onPartial(raw);
    }
  }
  if (!raw.trim())
  {
    throw new Error("Gemini stream returned no analysis text.");
  }
  return raw;
}

/**
 * @brief Pull text from one streamed interaction event.
 * @param event Stream event
 */
function streamEventText(event: unknown): { text: string; complete: boolean } | null
{
  if (!event || typeof event !== "object")
  {
    return null;
  }
  const record = event as {
    event_type?: unknown;
    delta?: { type?: unknown; text?: unknown };
    interaction?: { output_text?: unknown };
  };
  if (record.event_type === "step.delta" && record.delta?.type === "text" && typeof record.delta.text === "string")
  {
    return { text: record.delta.text, complete: false };
  }
  if (record.event_type === "interaction.completed" && typeof record.interaction?.output_text === "string")
  {
    return { text: record.interaction.output_text, complete: true };
  }
  return null;
}
