import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";
import { LIVE_MODEL_DUPLEX } from "../shared/constants";
import { supportsMidSessionText } from "../shared/context";
import { asFunctionCall, createToolRegistry, type ToolHandler } from "../tools/registry";
import { openMicrophone, openScreen, startJpegFrames, stopStream, type FrameCapture } from "./media";

export interface LiveSessionInfo
{
  interactionId: string;
  authToken: string;
  model: string;
  expiresAt: string | null;
  fallbackUsed: boolean;
}

export interface LiveClientHandlers
{
  onStatus(text: string): void;
  onCaption(speaker: string, text: string, interim: boolean): void;
  onToolEvent(text: string): void;
  onError(text: string): void;
}

export interface LiveClient
{
  start(options: { camera: boolean; seedContext?: string }): Promise<void>;
  shareScreen(): Promise<void>;
  sendTextTurn(text: string): Promise<void>;
  stop(): Promise<void>;
}

interface LiveConnection
{
  send(input: Record<string, unknown> | string): Promise<void>;
  receive(): AsyncGenerator<Record<string, unknown>>;
  complete(): Promise<void>;
  detach(): void;
}

/**
 * @brief Create a browser Live client. The API key never enters this module.
 * @param handlers UI callbacks
 * @param toolHandlers Optional extra tool handlers
 */
export function createLiveClient(
  handlers: LiveClientHandlers,
  toolHandlers: Record<string, ToolHandler> = {},
): LiveClient
{
  let micStream: MediaStream | null = null;
  let screenStream: MediaStream | null = null;
  let frames: FrameCapture | null = null;
  let connection: LiveConnection | null = null;
  let currentModel = LIVE_MODEL_DUPLEX;
  let stopped = false;

  const registry = createToolRegistry({
    emit_event: (args) =>
    {
      const kind = typeof args.kind === "string" ? args.kind : "notice";
      const text = typeof args.text === "string" ? args.text : "";
      handlers.onToolEvent(`${kind}: ${text}`);
      return { ok: true };
    },
    request_view: (args) =>
    {
      const reason = typeof args.reason === "string" ? args.reason : "Please share a view.";
      handlers.onStatus(reason);
      return { ok: true, waiting_for_user: true };
    },
    ...toolHandlers,
  });

  return {
    async start(options): Promise<void>
    {
      stopped = false;
      handlers.onStatus("Requesting camera and microphone…");
      try
      {
        micStream = await openMicrophone(options.camera);
        if (stopped)
        {
          await releaseMedia();
          throw new Error("Live start was cancelled.");
        }
        handlers.onStatus("Requesting a Live session…");
        const session = await requestSession(options.seedContext);
        if (stopped)
        {
          await releaseMedia();
          throw new Error("Live start was cancelled.");
        }
        currentModel = session.model;
        if (session.fallbackUsed)
        {
          handlers.onStatus(`Duplex was unavailable. Using ${session.model}.`);
        }

        const audioElement = ensureAudioElement();
        const client = new GoogleGenAI({
          apiKey: session.authToken,
          apiVersion: "v1beta",
        });

        const transport = new InteractionWebRTCTransport({
          mediaStream: micStream,
          audioElement,
        });

        connection = (await client.interactions.connect(session.interactionId, {
          transport,
          api_version: "v1beta",
        })) as unknown as LiveConnection;

        handlers.onStatus(`Live on ${session.model}.`);
        void readEvents(connection);

        if (options.camera)
        {
          frames = startJpegFrames(micStream, (jpeg) =>
          {
            void sendFrame(jpeg);
          }, 640);
        }
      }
      catch (error)
      {
        await releaseMedia();
        throw error;
      }
    },

    async shareScreen(): Promise<void>
    {
      screenStream = await openScreen();
      frames?.stop();
      frames = startJpegFrames(screenStream, (jpeg) =>
      {
        void sendFrame(jpeg);
      }, 1280);
      handlers.onStatus("Sharing the screen at about 1 frame per second.");
    },

    async sendTextTurn(text: string): Promise<void>
    {
      if (!connection)
      {
        throw new Error("No live session.");
      }
      if (!supportsMidSessionText(currentModel))
      {
        throw new Error(
          "Duplex cannot take a text turn mid-session. Seed context at start, share a frame, or return a tool result.",
        );
      }
      await connection.send({
        event_type: "input",
        content: [{ type: "text", text }],
      });
    },

    async stop(): Promise<void>
    {
      stopped = true;
      await releaseMedia();
    },
  };

  /**
   * @brief Stop every camera, microphone and screen track on any exit path.
   */
  async function releaseMedia(): Promise<void>
  {
    frames?.stop();
    frames = null;
    stopStream(screenStream);
    stopStream(micStream);
    screenStream = null;
    micStream = null;
    if (connection)
    {
      try
      {
        await connection.complete();
      }
      catch
      {
        connection.detach();
      }
      connection = null;
    }
  }

  /**
   * @brief Read server events until the session ends.
   * @param active Active connection
   */
  async function readEvents(active: LiveConnection): Promise<void>
  {
    const captions = new Map<string, { speaker: string; parts: string[] }>();
    try
    {
      for await (const event of active.receive())
      {
        if (stopped)
        {
          break;
        }
        const type = typeof event.event_type === "string" ? event.event_type : "";
        if (type === "output.transcript.start" && typeof event.transcript_id === "string")
        {
          captions.set(event.transcript_id, {
            speaker: typeof event.source === "string" ? event.source : "model",
            parts: [],
          });
        }
        else if (
          type === "output.transcript.delta" &&
          event.transcription_type !== "interim" &&
          typeof event.transcript_id === "string" &&
          typeof event.text === "string"
        )
        {
          captions.get(event.transcript_id)?.parts.push(event.text);
          const current = captions.get(event.transcript_id);
          if (current)
          {
            handlers.onCaption(current.speaker, current.parts.join(""), false);
          }
        }
        else if (type === "function_call")
        {
          const call = asFunctionCall(event);
          if (call)
          {
            const result = await registry.handle(call);
            await active.send(result as unknown as Record<string, unknown>);
          }
        }
        else if (type === "interaction.requires_reconnection")
        {
          handlers.onStatus("The Live connection needs to reconnect.");
        }
        else if (type === "error")
        {
          handlers.onError("The Live session reported an error.");
        }
      }
    }
    catch (error)
    {
      if (!stopped)
      {
        handlers.onError(error instanceof Error ? error.message : "Live receive failed.");
      }
    }
    finally
    {
      if (!stopped)
      {
        stopped = true;
        await releaseMedia();
      }
    }
  }

  /**
   * @brief Send one JPEG frame if a session is open.
   * @param jpegBase64 JPEG bytes as base64
   */
  async function sendFrame(jpegBase64: string): Promise<void>
  {
    if (!connection || stopped)
    {
      return;
    }
    await connection.send({
      event_type: "input.video.append",
      mime_type: "image/jpeg",
      data: jpegBase64,
    });
  }
}

/**
 * @brief Ask the server to create a Live interaction and mint a token.
 * @param seedContext Optional create-time silent context
 */
async function requestSession(seedContext?: string): Promise<LiveSessionInfo>
{
  const response = await fetch("/api/live/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ seedContext: seedContext ?? "" }),
  });
  const body = (await response.json()) as LiveSessionInfo & { message?: string; error?: string };
  if (!response.ok)
  {
    throw new Error(body.message || "Could not start Live mode.");
  }
  return body;
}

/**
 * @brief Ensure a hidden audio element exists for model speech.
 */
function ensureAudioElement(): HTMLAudioElement
{
  const existing = document.getElementById("live-audio");
  if (existing instanceof HTMLAudioElement)
  {
    return existing;
  }
  const audio = document.createElement("audio");
  audio.id = "live-audio";
  audio.autoplay = true;
  document.body.appendChild(audio);
  return audio;
}
