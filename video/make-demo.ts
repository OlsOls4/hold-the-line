import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { captureSessions } from "./capture";
import { composeDemo, probeDuration } from "./compose";
import { readFixtureStatus, resolveCopy } from "./fixtures";
import { narrateDemo } from "./narrate";
import type { ShotList } from "./types";

/**
 * @brief Record the app and write the demo draft from the shot list.
 */
async function main(): Promise<void>
{
  const shot = await readShotList();
  await assertServer(shot.baseUrl);
  const fixtures = await readFixtureStatus();
  const liveAvailable = await readLiveAvailable(shot.baseUrl);
  const copy = await resolveCopy(fixtures, liveAvailable);
  console.log(copy.placeholder
    ? "Replay fixtures are placeholders. The draft will carry a PLACEHOLDER RUN watermark."
    : "Recorded Gemini fixtures found. The draft will not carry the placeholder watermark.");
  const captures = await captureSessions(shot);
  const narrationPath = join(import.meta.dirname, "work", "narration.wav");
  const narrationMeta = join(import.meta.dirname, "work", "narration.json");
  if (await fileExists(narrationPath) && await fileExists(narrationMeta))
  {
    const saved = JSON.parse(await readFile(narrationMeta, "utf8")) as { model?: string; clips?: Array<{ text?: string }> };
    const savedText = (saved.clips ?? []).map((clip) => clip.text ?? "").join("\n");
    const planned = shot.scenes.flatMap((scene) => scene.captions.map((caption) => caption.text.replace(/^[“"]+|[”"]+$/g, "").trim()));
    const missing = planned.filter((line, index) => planned.indexOf(line) === index && !savedText.includes(line));
    if (missing.length > 0)
    {
      throw new Error("Saved narration does not match the current captions. Delete video/work/narration.wav and narration.json, then rebuild.");
    }
    console.log(`Reusing narration from ${saved.model ?? "saved clips"} with ${saved.clips?.length ?? 0} lines.`);
  }
  else
  {
    const narration = await narrateDemo(shot);
    console.log(`Narration used ${narration.model} with ${narration.clips.length} lines.`);
  }
  const output = await composeDemo(shot, captures, copy);
  const duration = await probeDuration(output);
  console.log(`Wrote ${output} (${duration.toFixed(2)} s)`);
  if (duration < shot.targetMinSeconds || duration > shot.targetMaxSeconds)
  {
    console.error(`Duration ${duration.toFixed(2)} s is outside ${shot.targetMinSeconds}-${shot.targetMaxSeconds} s.`);
    process.exitCode = 1;
  }
}

/**
 * @brief Load and lightly validate the shot list.
 */
async function readShotList(): Promise<ShotList>
{
  const raw = await readFile(join(import.meta.dirname, "shot-list.json"), "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object")
  {
    throw new Error("Shot list must be an object.");
  }
  const shot = parsed as ShotList;
  if (!Array.isArray(shot.sessions) || !Array.isArray(shot.scenes))
  {
    throw new Error("Shot list needs sessions and scenes.");
  }
  const planned = shot.scenes.reduce((sum, scene) => sum + scene.durationMs, 0) / 1000;
  if (planned < shot.targetMinSeconds || planned > shot.targetMaxSeconds)
  {
    throw new Error(`Shot list plans ${planned.toFixed(1)} s, outside ${shot.targetMinSeconds}-${shot.targetMaxSeconds} s.`);
  }
  return shot;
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
 * @brief Fail if the app is not already running.
 * @param baseUrl App origin
 */
async function assertServer(baseUrl: string): Promise<void>
{
  const response = await fetch(baseUrl);
  if (!response.ok)
  {
    throw new Error(`App is not reachable at ${baseUrl}. Start npm run dev first.`);
  }
}

/**
 * @brief Ask the running server whether live Gemini calls are available.
 * @param baseUrl App origin
 */
async function readLiveAvailable(baseUrl: string): Promise<boolean>
{
  try
  {
    const response = await fetch(new URL("/api/status", baseUrl));
    const body = (await response.json()) as { liveAvailable?: boolean };
    return body.liveAvailable === true;
  }
  catch
  {
    return false;
  }
}

void main().catch((error: unknown) =>
{
  console.error(error instanceof Error ? error.message : "Demo pipeline failed.");
  process.exitCode = 1;
});
