import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CaptureResult, ResolvedCopy, ShotList, ShotScene } from "./types";
import { fillTokens } from "./fixtures";

const WORK = join(import.meta.dirname, "work");
const FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf";
const TOP_BAND = 72;
const BOTTOM_BAND = 148;
const STAGE_LABEL = "STAGED CALLER · fictional scenario";

interface TimedScene
{
  scene: ShotScene;
  startMs: number;
  durationMs: number;
  sourceLabel: string;
}

/**
 * @brief Compose captured clips, cards, captions and the placeholder watermark.
 * @param shot Shot list
 * @param captures Recorded sessions
 * @param copy Resolved labels
 */
export async function composeDemo(shot: ShotList, captures: CaptureResult[], copy: ResolvedCopy): Promise<string>
{
  await mkdir(join(WORK, "scenes"), { recursive: true });
  await mkdir(join(import.meta.dirname, "out"), { recursive: true });
  const bySession = new Map(captures.map((item) => [item.sessionId, item]));
  const timed: TimedScene[] = [];
  let cursor = 0;
  const sceneFiles: string[] = [];

  for (const scene of shot.scenes)
  {
    const file = join(WORK, "scenes", `${scene.id}.mp4`);
    if (scene.kind === "card")
    {
      await renderCard(shot, scene, copy, file);
    }
    else
    {
      await renderClip(shot, scene, bySession, file);
    }
    sceneFiles.push(file);
    timed.push({
      scene,
      startMs: cursor,
      durationMs: scene.durationMs,
      sourceLabel: sourceLabelFor(scene, copy),
    });
    cursor += scene.durationMs;
  }

  const joined = join(WORK, "joined.mp4");
  await concatScenes(sceneFiles, joined);
  const assPath = join(WORK, "demo.ass");
  const srtPath = join(import.meta.dirname, "out", "demo-draft.srt");
  await writeFile(assPath, buildAss(shot, timed, copy));
  await writeFile(srtPath, buildSrt(timed, copy));
  const output = join(import.meta.dirname, "..", shot.output);
  await burnCaptions(joined, assPath, output, shot);
  return output;
}

/**
 * @brief Probe a media file duration in seconds.
 * @param path Media path
 */
export async function probeDuration(path: string): Promise<number>
{
  const output = await runCapture("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    path,
  ]);
  const duration = Number(output.trim());
  if (!Number.isFinite(duration))
  {
    throw new Error(`Could not read duration for ${path}`);
  }
  return duration;
}

/**
 * @brief Render a title or end card.
 * @param shot Shot list
 * @param scene Card scene
 * @param copy Resolved labels
 * @param output Output path
 */
async function renderCard(shot: ShotList, scene: ShotScene, copy: ResolvedCopy, output: string): Promise<void>
{
  const title = escapeDraw(fillTokens(scene.title || "Hold the Line", copy, scene.source));
  const subtitle = escapeDraw(fillTokens(scene.subtitle || "", copy, scene.source));
  const url = escapeDraw(fillTokens(scene.url || "", copy, scene.source));
  const seconds = (scene.durationMs / 1000).toFixed(3);
  const lines = [
    `drawtext=fontfile=${FONT}:text='${title}':fontsize=84:fontcolor=0xf4efe6:x=(w-text_w)/2:y=(h-text_h)/2-70+8*sin(2*PI*t/3)`,
    `drawtext=fontfile=${FONT}:text='${subtitle}':fontsize=40:fontcolor=0xe0a14a:x=(w-text_w)/2:y=(h-text_h)/2+20+6*sin(2*PI*t/3)`,
  ];
  if (url)
  {
    lines.push(`drawtext=fontfile=${FONT}:text='${url}':fontsize=28:fontcolor=0xf4efe6:x=(w-text_w)/2:y=(h-text_h)/2+80`);
  }
  const filter = lines.join(",");
  await run("ffmpeg", [
    "-y",
    "-f", "lavfi",
    "-i", `color=c=0x12110f:s=${shot.width}x${shot.height}:d=${seconds}:r=${shot.fps}`,
    "-vf", filter,
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-r", String(shot.fps),
    output,
  ]);
}

/**
 * @brief Trim, frame and optionally zoom one captured scene.
 * @param shot Shot list
 * @param scene Clip scene
 * @param captures Recorded sessions
 * @param output Output path
 */
async function renderClip(
  shot: ShotList,
  scene: ShotScene,
  captures: Map<string, CaptureResult>,
  output: string,
): Promise<void>
{
  if (!scene.session || !scene.fromMarker)
  {
    throw new Error(`Clip ${scene.id} needs a session and a fromMarker.`);
  }
  const capture = captures.get(scene.session);
  if (!capture)
  {
    throw new Error(`No capture for session ${scene.session}.`);
  }
  const marker = capture.markers.find((item) => item.name === scene.fromMarker);
  if (!marker)
  {
    throw new Error(`Session ${scene.session} has no marker ${scene.fromMarker}.`);
  }
  const start = Math.max(0, marker.tMs / 1000);
  const duration = scene.durationMs / 1000;
  const appHeight = shot.height - TOP_BAND - BOTTOM_BAND;
  const frameFilters = [
    `scale=${shot.width}:${appHeight}:force_original_aspect_ratio=decrease`,
    `pad=${shot.width}:${appHeight}:(ow-iw)/2:(oh-ih)/2:color=0x12110f`,
  ];
  if (scene.zoom)
  {
    const zoomStart = (scene.zoom.atMs / 1000).toFixed(3);
    const zoomEnd = ((scene.zoom.atMs + scene.zoom.durationMs) / 1000).toFixed(3);
    const scale = scene.zoom.scale;
    frameFilters.push(
      `scale=w='if(between(t,${zoomStart},${zoomEnd}),iw*${scale},iw)':h='if(between(t,${zoomStart},${zoomEnd}),ih*${scale},ih)':eval=frame`,
      `crop=${shot.width}:${appHeight}:0:0`,
    );
  }
  frameFilters.push(`pad=${shot.width}:${shot.height}:0:${TOP_BAND}:color=0x12110f`);
  frameFilters.push(`scale=w='iw*(1+0.012*t/${duration.toFixed(3)})':h='ih*(1+0.012*t/${duration.toFixed(3)})':eval=frame`);
  frameFilters.push(`crop=${shot.width}:${shot.height}:0:0`);
  frameFilters.push(`fps=${shot.fps}`);
  const holdMarker = scene.holdMarker
    ? capture.markers.find((item) => item.name === scene.holdMarker)
    : undefined;
  const holdMs = scene.holdMs ?? 0;
  if (scene.holdMarker && (!holdMarker || holdMs <= 0))
  {
    throw new Error(`Clip ${scene.id} needs marker ${scene.holdMarker} and a hold.`);
  }
  if (holdMarker && holdMs > 0)
  {
    const holdAt = Math.max(start, holdMarker.tMs / 1000);
    const before = Math.max(0.04, holdAt - start);
    const hold = holdMs / 1000;
    const after = Math.max(0.04, duration - before - hold);
    const graph = [
      `[0:v]trim=start=${start.toFixed(3)}:duration=${before.toFixed(3)},setpts=PTS-STARTPTS[pre]`,
      `[0:v]trim=start=${holdAt.toFixed(3)}:duration=0.040,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)},trim=duration=${hold.toFixed(3)},setpts=PTS-STARTPTS[hold]`,
      `[0:v]trim=start=${holdAt.toFixed(3)}:duration=${after.toFixed(3)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${after.toFixed(3)},trim=duration=${after.toFixed(3)},setpts=PTS-STARTPTS[post]`,
      `[pre][hold][post]concat=n=3:v=1:a=0,${frameFilters.join(",")}[v]`,
    ].join(";");
    await run("ffmpeg", [
      "-y",
      "-i", capture.videoPath,
      "-filter_complex", graph,
      "-map", "[v]",
      "-an",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-r", String(shot.fps),
      output,
    ]);
    return;
  }
  const filters = [
    `trim=start=${start.toFixed(3)}:duration=${duration.toFixed(3)}`,
    "setpts=PTS-STARTPTS",
    `tpad=stop_mode=clone:stop_duration=${duration.toFixed(3)}`,
    `trim=duration=${duration.toFixed(3)}`,
    "setpts=PTS-STARTPTS",
    ...frameFilters,
  ];
  await run("ffmpeg", [
    "-y",
    "-i", capture.videoPath,
    "-vf", filters.join(","),
    "-an",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-r", String(shot.fps),
    output,
  ]);
}

/**
 * @brief Join scene files in order.
 * @param files Scene paths
 * @param output Joined path
 */
async function concatScenes(files: string[], output: string): Promise<void>
{
  const listPath = join(WORK, "concat.txt");
  const body = files.map((file) => `file '${file.replaceAll("'", "'\\''")}'`).join("\n");
  await writeFile(listPath, `${body}\n`);
  await run("ffmpeg", [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", listPath,
    "-c", "copy",
    output,
  ]);
}

/**
 * @brief Burn the ASS captions onto the joined cut and write the draft.
 * @param input Joined video
 * @param assPath ASS path
 * @param output Draft path
 * @param shot Shot list
 */
async function burnCaptions(input: string, assPath: string, output: string, shot: ShotList): Promise<void>
{
  const escaped = assPath.replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "\\'");
  const duration = (await probeDuration(input)).toFixed(3);
  const bed = join(WORK, "bed.wav");
  await run("ffmpeg", [
    "-y",
    "-f", "lavfi",
    "-i", `sine=frequency=196:sample_rate=44100:duration=${duration}`,
    "-f", "lavfi",
    "-i", `sine=frequency=247:sample_rate=44100:duration=${duration}`,
    "-f", "lavfi",
    "-i", `sine=frequency=294:sample_rate=44100:duration=${duration}`,
    "-filter_complex",
    "[0]volume=0.035[a0];[1]volume=0.025[a1];[2]volume=0.018[a2];[a0][a1][a2]amix=inputs=3:normalize=0,afade=t=in:st=0:d=1.2,afade=t=out:st=" +
      String(Math.max(0, Number(duration) - 1.6)) +
      ":d=1.6",
    bed,
  ]);
  const narration = join(WORK, "narration.wav");
  const mixed = join(WORK, "mix.wav");
  await run("ffmpeg", [
    "-y",
    "-i", bed,
    "-i", narration,
    "-filter_complex",
    "[0]volume=0.22[bed];[1]volume=0.88[voice];[bed][voice]amix=inputs=2:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-2.2:LRA=11,aresample=44100",
    mixed,
  ]);
  await run("ffmpeg", [
    "-y",
    "-i", input,
    "-i", mixed,
    "-vf", `ass=${escaped}`,
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-crf", "20",
    "-c:a", "aac",
    "-shortest",
    "-movflags", "+faststart",
    "-r", String(shot.fps),
    output,
  ]);
}

/**
 * @brief Build the burned-in ASS file, including the staged-caller label.
 * @param shot Shot list
 * @param timed Timed scenes
 * @param copy Resolved labels
 */
function buildAss(shot: ShotList, timed: TimedScene[], copy: ResolvedCopy): string
{
  const end = formatAss(timed.reduce((sum, item) => sum + item.durationMs, 0));
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${shot.width}`,
    `PlayResY: ${shot.height}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Stage,Liberation Sans,32,&H00E6EFF4,&H000000FF,&H0012100F,&H0012100F,-1,0,0,0,100,100,0,0,1,0,0,7,36,36,18,1",
    "Style: Source,Liberation Sans,28,&H004AA1E0,&H000000FF,&H0012100F,&H0012100F,-1,0,0,0,100,100,0,0,1,0,0,9,36,36,22,1",
    "Style: Caption,Liberation Sans,40,&H00FFFFFF,&H000000FF,&H0012100F,&H0012100F,-1,0,0,0,100,100,0,0,3,0,0,2,80,80,36,1",
    "Style: Watermark,Liberation Sans,28,&H0000C8FF,&H000000FF,&H0012100F,&H0012100F,-1,0,0,0,100,100,0,0,1,0,0,8,36,36,40,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 0,0:00:00.00,${end},Stage,,0,0,0,,${STAGE_LABEL}`,
  ];
  if (copy.placeholder)
  {
    lines.push(`Dialogue: 1,0:00:00.00,${end},Watermark,,0,0,0,,PLACEHOLDER RUN`);
  }
  for (const item of timed)
  {
    const start = formatAss(item.startMs);
    const stop = formatAss(item.startMs + item.durationMs);
    lines.push(`Dialogue: 0,${start},${stop},Source,,0,0,0,,${escapeAss(item.sourceLabel)}`);
    for (const caption of item.scene.captions)
    {
      const text = fillTokens(caption.text, copy, item.scene.source);
      const captionStart = formatAss(item.startMs + caption.atMs);
      const captionEnd = formatAss(item.startMs + caption.atMs + caption.durationMs);
      lines.push(`Dialogue: 0,${captionStart},${captionEnd},Caption,,0,0,0,,${escapeAss(text)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * @brief Write a sidecar SRT of the burned-in captions.
 * @param timed Timed scenes
 * @param copy Resolved labels
 */
function buildSrt(timed: TimedScene[], copy: ResolvedCopy): string
{
  const blocks: string[] = [];
  let index = 1;
  for (const item of timed)
  {
    for (const caption of item.scene.captions)
    {
      const text = fillTokens(caption.text, copy, item.scene.source);
      const start = formatSrt(item.startMs + caption.atMs);
      const end = formatSrt(item.startMs + caption.atMs + caption.durationMs);
      blocks.push(`${index}\n${start} --> ${end}\n${text}\n`);
      index += 1;
    }
  }
  return blocks.join("\n");
}

/**
 * @brief Choose the per-scene source label.
 * @param scene Shot scene
 * @param copy Resolved labels
 */
function sourceLabelFor(scene: ShotScene, copy: ResolvedCopy): string
{
  if (scene.source === "card")
  {
    return "Edited screen recording";
  }
  if (scene.id === "supplier")
  {
    return copy.supplierSource;
  }
  if (scene.source === "replay")
  {
    return copy.replaySource;
  }
  if (scene.source === "eval")
  {
    return "Held-out evaluation · not real calls";
  }
  return copy.challengeSource;
}

/**
 * @brief Format milliseconds as an ASS timestamp.
 * @param ms Milliseconds
 */
function formatAss(ms: number): string
{
  const total = Math.max(0, ms);
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const centi = Math.floor((total % 1000) / 10);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(centi).padStart(2, "0")}`;
}

/**
 * @brief Format milliseconds as an SRT timestamp.
 * @param ms Milliseconds
 */
function formatSrt(ms: number): string
{
  const total = Math.max(0, ms);
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

/**
 * @brief Escape text for an ASS dialogue line.
 * @param text Caption text
 */
function escapeAss(text: string): string
{
  return text.replaceAll("\\", "\\\\").replaceAll("{", "\\{").replaceAll("}", "\\}").replaceAll("\n", "\\N");
}

/**
 * @brief Escape text for ffmpeg drawtext.
 * @param text Card text
 */
function escapeDraw(text: string): string
{
  return text.replaceAll("\\", "\\\\").replaceAll(":", "\\:").replaceAll("'", "\\'");
}

/**
 * @brief Run a command and fail if it exits non-zero.
 * @param command Command name
 * @param args Arguments
 */
async function run(command: string, args: string[]): Promise<void>
{
  await runCapture(command, args);
}

/**
 * @brief Run a command and return stdout.
 * @param command Command name
 * @param args Arguments
 */
function runCapture(command: string, args: string[]): Promise<string>
{
  return new Promise((resolve, reject) =>
  {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) =>
    {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) =>
    {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) =>
    {
      if (code === 0)
      {
        resolve(stdout);
        return;
      }
      reject(new Error(`${command} failed (${code}): ${stderr.slice(-1200)}`));
    });
  });
}
