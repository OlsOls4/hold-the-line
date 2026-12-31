import { LIVE_MODEL_DUPLEX, LIVE_MODEL_TURN } from "./constants";

export type LiveModelId = typeof LIVE_MODEL_DUPLEX | typeof LIVE_MODEL_TURN;

export type ContextChannel =
  | "create_time_silent_seed"
  | "video_frame"
  | "tool_result"
  | "mid_session_text_turn";

export interface ContextPlan
{
  model: LiveModelId;
  channels: ContextChannel[];
  notes: string[];
}

/**
 * @brief Describe how structured context can enter a Live session.
 * @param model Live model identifier
 *
 * Verified against the Live Interactions and Duplex guides on 31 Dec 2026:
 * gemini-live-duplex-1 accepts streaming audio, 1 FPS JPEG frames, and
 * create-time silent seeding. It does not accept mid-session discrete text
 * turns, static files, URI inputs, or documents. gemini-live-1 can also take
 * discrete text turns mid-session.
 */
export function planStructuredContext(model: LiveModelId): ContextPlan
{
  if (model === LIVE_MODEL_DUPLEX)
  {
    return {
      model,
      channels: ["create_time_silent_seed", "video_frame", "tool_result"],
      notes: [
        "Seed known context when the interaction is created, using input plus input_mode silent.",
        "Show a letter, screen or camera view as 1 FPS JPEG frames. Duplex can see frames; it cannot ingest a file mid-session.",
        "Return extracted document claims to the model as a function_result after a tool call.",
        "Do not send a mid-session input text turn to Duplex. The API rejects discrete text turns on this model.",
      ],
    };
  }

  return {
    model,
    channels: [
      "create_time_silent_seed",
      "video_frame",
      "tool_result",
      "mid_session_text_turn",
    ],
    notes: [
      "Live 1 supports the same seed, frame and tool-result paths as Duplex.",
      "Live 1 can also receive a discrete text turn mid-session. Wrap document text as untrusted data before sending it.",
    ],
  };
}

/**
 * @brief Return whether a model accepts a mid-session discrete text turn.
 * @param model Live model identifier
 */
export function supportsMidSessionText(model: string): boolean
{
  return model === LIVE_MODEL_TURN;
}

/**
 * @brief Build the create-time silent seed payload for a Live interaction.
 * @param contextText Structured context, already wrapped if it came from a document
 */
export function buildSilentSeed(contextText: string): {
  input: string;
  input_mode: "silent";
}
{
  return {
    input: contextText,
    input_mode: "silent",
  };
}

/**
 * @brief Choose the next context channel for a running session.
 * @param model Live model identifier
 * @param sessionStarted Whether the browser is already connected
 */
export function chooseContextChannel(
  model: string,
  sessionStarted: boolean,
): ContextChannel
{
  if (!sessionStarted)
  {
    return "create_time_silent_seed";
  }
  if (supportsMidSessionText(model))
  {
    return "mid_session_text_turn";
  }
  return "video_frame";
}
