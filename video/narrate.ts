import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GoogleGenAI, Modality } from "@google/genai";
import type { ShotList } from "./types";

const WORK = join(import.meta.dirname, "work");
const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"] as const;
const VOICE_NAME = "Kore";

export interface NarrationClip
{
  startMs: number;
  path: string;
  text: string;
}

export interface NarrationResult
{
  model: string;
  clips: NarrationClip[];
  mixPath: string;
}

/**
 * @brief Speak each caption in a calm British voice and mix the clips onto one track.
 * @param shot Shot list
 */
export async function narrateDemo(shot: ShotList): Promise<NarrationResult>
{
  const key = process.env.GEMINI_API_KEY?.trim();
  const apiBase = process.env.HOLD_THE_LINE_API_BASE?.trim() ?? "";
  await mkdir(join(WORK, "narration"), { recursive: true });
  const client = key ? new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" }) : null;
  const saved = await readSavedNarration();
  await snapshotSavedClips(saved.byText);
  const clips: NarrationClip[] = [];
  let modelUsed = saved.model;
  let previousSpoken = "";
  let cursor = 0;
  let index = 0;
  let reused = 0;
  let spokenCount = 0;
  for (const scene of shot.scenes)
  {
    for (const caption of scene.captions)
    {
      const text = spokenLine(caption.text);
      if (text === previousSpoken)
      {
        continue;
      }
      const path = join(WORK, "narration", `line-${String(index).padStart(2, "0")}.wav`);
      const existing = saved.byText.get(text);
      if (existing && await fileExists(existing))
      {
        await copyFile(existing, path);
        reused += 1;
      }
      else
      {
        if (!key && !apiBase)
        {
          throw new Error(`Narration needs GEMINI_API_KEY to speak a changed line: ${text}`);
        }
        const spoken = client
          ? await speakLine(client, text, path)
          : await speakLineViaPublishedApi(apiBase, text, path);
        modelUsed = spoken.model;
        spokenCount += 1;
      }
      clips.push({ startMs: cursor + caption.atMs, path, text });
      previousSpoken = text;
      index += 1;
    }
    cursor += scene.durationMs;
  }
  const mixPath = join(WORK, "narration.wav");
  await mixNarration(clips, cursor, mixPath);
  await writeFile(join(WORK, "narration.json"), `${JSON.stringify({ model: modelUsed || "gemini-3.8-flash-tts", clips }, null, 2)}\n`);
  console.log(`Narration reused ${reused} line(s) and spoke ${spokenCount} changed line(s).`);
  return { model: modelUsed || "gemini-3.8-flash-tts", clips, mixPath };
}

/**
 * @brief Copy saved clips aside so a later line cannot overwrite a clip still needed.
 * @param byText Saved clip paths keyed by spoken text
 */
async function snapshotSavedClips(byText: Map<string, string>): Promise<void>
{
  const reuseDir = join(WORK, "narration-reuse");
  await mkdir(reuseDir, { recursive: true });
  let index = 0;
  for (const [text, path] of byText)
  {
    if (!await fileExists(path))
    {
      continue;
    }
    const snapshot = join(reuseDir, `saved-${String(index).padStart(2, "0")}.wav`);
    await copyFile(path, snapshot);
    byText.set(text, snapshot);
    index += 1;
  }
}

/**
 * @brief Load previously spoken lines so unchanged narration can be reused.
 */
async function readSavedNarration(): Promise<{ model: string; byText: Map<string, string> }>
{
  const byText = new Map<string, string>();
  try
  {
    const raw = await readFile(join(WORK, "narration.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    {
      return { model: "", byText };
    }
    const record = parsed as { model?: unknown; clips?: unknown };
    const model = typeof record.model === "string" ? record.model : "";
    if (!Array.isArray(record.clips))
    {
      return { model, byText };
    }
    for (const clip of record.clips)
    {
      if (!clip || typeof clip !== "object" || Array.isArray(clip))
      {
        continue;
      }
      const item = clip as { text?: unknown; path?: unknown };
      if (typeof item.text === "string" && typeof item.path === "string")
      {
        byText.set(item.text, item.path);
      }
    }
    return { model, byText };
  }
  catch
  {
    return { model: "", byText };
  }
}

/**
 * @brief True when a path already exists.
 * @param path File path
 */
async function fileExists(path: string): Promise<boolean>
{
  try
  {
    await access(path);
    return true;
  }
  catch
  {
    return false;
  }
}

/**
 * @brief Turn a caption into a spoken line.
 * @param text Caption text
 */
function spokenLine(text: string): string
{
  return text.replace(/^[“"]+|[”"]+$/g, "").trim();
}

/**
 * @brief Ask Gemini TTS for one calm British line and write a WAV file.
 * @param client Gemini client
 * @param text Spoken line
 * @param path Output WAV path
 */
async function speakLine(
  client: GoogleGenAI,
  text: string,
  path: string,
): Promise<{ model: string }>
{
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
              prebuiltVoiceConfig: { voiceName: VOICE_NAME },
            },
          },
        },
      });
      const inline = response.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
      if (!inline?.data)
      {
        throw new Error(`${model} returned no audio.`);
      }
      const bytes = Buffer.from(inline.data, "base64");
      const mime = inline.mimeType || "";
      if (mime.includes("wav") || bytes.subarray(0, 4).toString() === "RIFF")
      {
        await writeFile(path, bytes);
      }
      else
      {
        await writeFile(path, wrapPcm(bytes, 24000));
      }
      return { model };
    }
    catch (error)
    {
      lastError = error instanceof Error ? error.message : `${model} failed.`;
    }
  }
  throw new Error(lastError);
}

/**
 * @brief Place each narration clip at its caption start on a silent timeline.
 * @param clips Spoken clips
 * @param durationMs Full demo duration
 * @param output Mix path
 */
async function mixNarration(clips: NarrationClip[], durationMs: number, output: string): Promise<void>
{
  const { spawn } = await import("node:child_process");
  const duration = (durationMs / 1000).toFixed(3);
  const args = ["-y", "-f", "lavfi", "-i", `anullsrc=r=24000:cl=mono:d=${duration}`];
  for (const clip of clips)
  {
    args.push("-i", clip.path);
  }
  const delayed = clips.map((clip, index) =>
  {
    const delay = Math.max(0, clip.startMs);
    return `[${index + 1}]adelay=${delay}|${delay},volume=1.0[n${index}]`;
  });
  const mixInputs = ["[0]", ...clips.map((_, index) => `[n${index}]`)].join("");
  const filter = `${delayed.join(";")};${mixInputs}amix=inputs=${clips.length + 1}:normalize=0:dropout_transition=0`;
  args.push("-filter_complex", filter, "-ar", "44100", "-ac", "1", output);
  await run(spawn, "ffmpeg", args);
}

/**
 * @brief Ask the published app to speak one line when no local Gemini key is set.
 * @param apiBase Published app origin
 * @param text Spoken line
 * @param path Output WAV path
 */
async function speakLineViaPublishedApi(
  apiBase: string,
  text: string,
  path: string,
): Promise<{ model: string }>
{
  const response = await fetch(`${apiBase.replace(/\/$/, "")}/api/narrate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const body: unknown = await response.json();
  if (!body || typeof body !== "object")
  {
    throw new Error(`Published narration returned ${response.status}.`);
  }
  const record = body as { audioBase64?: unknown; mimeType?: unknown; model?: unknown; message?: unknown };
  if (typeof record.audioBase64 !== "string" || typeof record.model !== "string")
  {
    const message = typeof record.message === "string" ? record.message : `HTTP ${response.status}`;
    throw new Error(message);
  }
  const bytes = Buffer.from(record.audioBase64, "base64");
  const mime = typeof record.mimeType === "string" ? record.mimeType : "";
  if (mime.includes("wav") || bytes.subarray(0, 4).toString() === "RIFF")
  {
    await writeFile(path, bytes);
  }
  else
  {
    await writeFile(path, wrapPcm(bytes, 24000));
  }
  return { model: record.model };
}

/**
 * @brief Wrap raw 16-bit PCM as a WAV file.
 * @param pcm Raw PCM bytes
 * @param sampleRate Sample rate
 */
function wrapPcm(pcm: Buffer, sampleRate: number): Buffer
{
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * @brief Run a command and fail if it exits non-zero.
 * @param spawn Child process starter
 * @param command Command name
 * @param args Arguments
 */
function run(
  spawn: typeof import("node:child_process").spawn,
  command: string,
  args: string[],
): Promise<void>
{
  return new Promise((resolve, reject) =>
  {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) =>
    {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) =>
    {
      if (code === 0)
      {
        resolve();
        return;
      }
      reject(new Error(`${command} failed (${code}): ${stderr.slice(-800)}`));
    });
  });
}
