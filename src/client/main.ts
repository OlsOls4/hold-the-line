import { playReplay, parseReplayRun, replayBanner, type ReplayHandle } from "../replay/engine";
import { createLiveClient, type LiveClient } from "./live";

const replayBannerEl = required("replay-banner");
const liveStatusEl = required("live-status");
const logEl = required("log");
const seedEl = required("seed-context") as HTMLTextAreaElement;

let replay: ReplayHandle | null = null;
let live: LiveClient | null = null;

/**
 * @brief Boot the thin foundation UI.
 */
async function boot(): Promise<void>
{
  await loadReplayBanner();
  await loadLiveStatus();

  required("play-replay").addEventListener("click", () =>
  {
    void startReplay();
  });
  required("stop-replay").addEventListener("click", () =>
  {
    replay?.stop();
    appendLog("Replay stopped.");
  });
  required("start-live").addEventListener("click", () =>
  {
    void startLive(false);
  });
  required("start-camera").addEventListener("click", () =>
  {
    void startLive(true);
  });
  required("share-screen").addEventListener("click", () =>
  {
    void live?.shareScreen().catch(showError);
  });
  required("stop-live").addEventListener("click", () =>
  {
    void live?.stop();
    liveStatusEl.textContent = "Live session stopped.";
  });
}

/**
 * @brief Load the replay fixture banner without playing it.
 */
async function loadReplayBanner(): Promise<void>
{
  const run = await fetchReplay();
  replayBannerEl.textContent = replayBanner(run);
  replayBannerEl.classList.toggle("placeholder", run.kind === "placeholder");
}

/**
 * @brief Ask the server whether Live mode can run.
 */
async function loadLiveStatus(): Promise<void>
{
  try
  {
    const response = await fetch("/api/status");
    const body = (await response.json()) as { message?: string; liveAvailable?: boolean };
    liveStatusEl.textContent = body.message || "Live status unknown.";
  }
  catch
  {
    liveStatusEl.textContent =
      "The token server is not reachable. Replay still works if the fixture can be loaded.";
  }
}

/**
 * @brief Play the labelled replay fixture.
 */
async function startReplay(): Promise<void>
{
  replay?.stop();
  logEl.replaceChildren();
  const run = await fetchReplay();
  replayBannerEl.textContent = replayBanner(run);
  replay = playReplay(run, (event) =>
  {
    const speaker = event.speaker ? `${event.speaker}: ` : "";
    appendLog(`${speaker}${event.text || event.type}`);
  });
}

/**
 * @brief Start a Live session from the browser.
 * @param camera Whether to include the camera
 */
async function startLive(camera: boolean): Promise<void>
{
  liveStatusEl.textContent = "Starting Live mode…";
  live = createLiveClient({
    onStatus: (text) =>
    {
      liveStatusEl.textContent = text;
    },
    onCaption: (speaker, text) =>
    {
      appendLog(`${speaker}: ${text}`);
    },
    onToolEvent: (text) =>
    {
      appendLog(`Tool · ${text}`);
    },
    onError: (text) =>
    {
      liveStatusEl.textContent = text;
    },
  });

  try
  {
    await live.start({
      camera,
      seedContext: seedEl.value.trim(),
    });
  }
  catch (error)
  {
    showError(error);
  }
}

/**
 * @brief Fetch and validate the replay fixture.
 */
async function fetchReplay()
{
  const response = await fetch("/fixtures/replay-demo.json");
  return parseReplayRun(await response.json());
}

/**
 * @brief Append one line to the event log.
 * @param text Line text
 */
function appendLog(text: string): void
{
  const item = document.createElement("li");
  item.textContent = text;
  logEl.appendChild(item);
}

/**
 * @brief Show an error in the live status line.
 * @param error Unknown error
 */
function showError(error: unknown): void
{
  liveStatusEl.textContent = error instanceof Error ? error.message : "Something went wrong.";
}

/**
 * @brief Find a required element by id.
 * @param id Element id
 */
function required(id: string): HTMLElement
{
  const element = document.getElementById(id);
  if (!element)
  {
    throw new Error(`Missing element #${id}`);
  }
  return element;
}

void boot();
