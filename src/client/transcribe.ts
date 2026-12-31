import { GoogleGenAI, Modality } from "@google/genai";
import { LIVE_SESSION_MAX_MS, TRANSCRIBE_LIVE_MODEL } from "../shared/constants";
import { stopStream } from "./media";

export interface TranscribeHandlers
{
  onStatus(text: string): void;
  onCaption(text: string, interim: boolean): void;
  onError(text: string): void;
}

export interface TranscribeClient
{
  start(): Promise<MediaStream>;
  stop(): Promise<void>;
}

interface TranscribeToken
{
  authToken: string;
  model: string;
}

interface LiveSessionLike
{
  sendRealtimeInput(input: { audio?: { data: string; mimeType: string }; audioStreamEnd?: boolean }): void;
  close(): void;
}

/**
 * @brief Create a camera-first transcription client. The long-lived key never enters this module.
 * @param handlers UI callbacks
 */
export function createTranscribeClient(handlers: TranscribeHandlers): TranscribeClient
{
  let stream: MediaStream | null = null;
  let session: LiveSessionLike | null = null;
  let audioContext: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let stopped = false;
  let expiryTimer: number | null = null;

  return {
    async start(): Promise<MediaStream>
    {
      stopped = false;
      handlers.onStatus("Requesting camera and microphone…");
      try
      {
        stream = await openCapture();
        if (stopped)
        {
          await cleanup();
          throw new Error("Live start was cancelled.");
        }
        handlers.onStatus("Requesting a transcription token…");
        const token = await requestToken();
        if (stopped)
        {
          await cleanup();
          throw new Error("Live start was cancelled.");
        }

        const client = new GoogleGenAI({
          apiKey: token.authToken,
          apiVersion: "v1beta",
        });

        session = (await client.live.connect({
          model: token.model || TRANSCRIBE_LIVE_MODEL,
          config: {
            responseModalities: [Modality.TEXT],
            inputAudioTranscription: {
              languageCodes: [],
            },
          },
          callbacks: {
            onmessage: (message) =>
            {
              const content = message.serverContent;
              const interim = content?.interimInputTranscription?.text;
              const finished = content?.inputTranscription?.text;
              if (interim)
              {
                handlers.onCaption(interim, true);
              }
              if (finished)
              {
                handlers.onCaption(finished, false);
              }
            },
            onerror: () =>
            {
              handlers.onError("Live transcription reported an error.");
              void cleanup();
            },
            onclose: () =>
            {
              if (!stopped)
              {
                handlers.onError("Live transcription closed. Replay still works.");
              }
              void cleanup();
            },
          },
        })) as unknown as LiveSessionLike;

        await startPcmPump(stream);
        expiryTimer = window.setTimeout(() =>
        {
          handlers.onStatus("The live session reached its time limit and stopped.");
          void cleanup();
        }, LIVE_SESSION_MAX_MS);
        handlers.onStatus(`Listening with ${token.model || TRANSCRIBE_LIVE_MODEL}.`);
        return stream;
      }
      catch (error)
      {
        await cleanup();
        throw error;
      }
    },

    async stop(): Promise<void>
    {
      stopped = true;
      await cleanup();
    },
  };

  /**
   * @brief Capture 16 kHz PCM and send 100 ms chunks.
   * @param media Camera and microphone stream
   */
  async function startPcmPump(media: MediaStream): Promise<void>
  {
    audioContext = new AudioContext({ sampleRate: 16000 });
    if (audioContext.state === "suspended")
    {
      await audioContext.resume();
    }
    const source = audioContext.createMediaStreamSource(media);
    processor = audioContext.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (event) =>
    {
      if (stopped || !session)
      {
        return;
      }
      const input = event.inputBuffer.getChannelData(0);
      const pcm = floatTo16BitPcm(input);
      session.sendRealtimeInput({
        audio: {
          data: bytesToBase64(pcm),
          mimeType: "audio/pcm;rate=16000",
        },
      });
    };
    source.connect(processor);
    processor.connect(audioContext.destination);
  }

  /**
   * @brief Stop tracks, audio and the live session on every exit path.
   */
  async function cleanup(): Promise<void>
  {
    if (expiryTimer !== null)
    {
      window.clearTimeout(expiryTimer);
      expiryTimer = null;
    }
    processor?.disconnect();
    processor = null;
    if (session)
    {
      try
      {
        session.sendRealtimeInput({ audioStreamEnd: true });
      }
      catch
      {
        // The socket may already be closed.
      }
      session.close();
      session = null;
    }
    if (audioContext)
    {
      await audioContext.close();
      audioContext = null;
    }
    stopStream(stream);
    stream = null;
  }
}

/**
 * @brief Open the microphone, and the camera when the device allows it.
 */
async function openCapture(): Promise<MediaStream>
{
  try
  {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: { facingMode: "environment", width: 1280, height: 720 },
    });
  }
  catch
  {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  }
}

/**
 * @brief Ask the server for a constrained transcription token.
 */
async function requestToken(): Promise<TranscribeToken>
{
  const response = await fetch("/api/transcribe/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const body = (await response.json()) as TranscribeToken & { message?: string };
  if (!response.ok)
  {
    throw new Error(body.message || "Could not start transcription.");
  }
  return body;
}

/**
 * @brief Convert float samples to little-endian 16-bit PCM.
 * @param input Float audio samples
 */
function floatTo16BitPcm(input: Float32Array): Uint8Array
{
  const bytes = new Uint8Array(input.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < input.length; index += 1)
  {
    const sample = Math.max(-1, Math.min(1, input[index] ?? 0));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return bytes;
}

/**
 * @brief Encode bytes as base64 without a data-URL prefix.
 * @param bytes PCM bytes
 */
function bytesToBase64(bytes: Uint8Array): string
{
  let binary = "";
  for (const byte of bytes)
  {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}
