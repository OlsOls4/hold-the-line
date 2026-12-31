import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { CaptureMarker, CaptureResult, ShotAction, ShotList, ShotSession } from "./types";

const WORK = join(import.meta.dirname, "work");

/**
 * @brief Record every shot-list session from the running app.
 * @param shot Shot list
 */
export async function captureSessions(shot: ShotList): Promise<CaptureResult[]>
{
  await mkdir(join(WORK, "raw"), { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const results: CaptureResult[] = [];
  try
  {
    for (const session of shot.sessions)
    {
      results.push(await captureSession(browser, shot, session));
    }
  }
  finally
  {
    await browser.close();
  }
  return results;
}

/**
 * @brief Record one session and write its marker file.
 * @param browser Playwright browser
 * @param shot Shot list
 * @param session Session to record
 */
async function captureSession(browser: Browser, shot: ShotList, session: ShotSession): Promise<CaptureResult>
{
  const rawDir = join(WORK, "raw", session.id);
  await mkdir(rawDir, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: shot.width, height: shot.height },
    recordVideo: { dir: rawDir, size: { width: shot.width, height: shot.height } },
  });
  const page = await context.newPage();
  const started = Date.now();
  const markers: CaptureMarker[] = [];
  try
  {
    for (const action of session.actions)
    {
      await runAction(page, shot.baseUrl, action, markers, started);
    }
  }
  finally
  {
    const video = page.video();
    await context.close();
    const videoPath = video ? await video.path() : "";
    if (!videoPath)
    {
      throw new Error(`Session ${session.id} produced no video.`);
    }
    await writeFile(join(WORK, `${session.id}.markers.json`), `${JSON.stringify(markers, null, 2)}\n`);
    return { sessionId: session.id, videoPath, markers };
  }
}

/**
 * @brief Run one scripted browser action and record a marker when asked.
 * @param page Playwright page
 * @param baseUrl App origin
 * @param action Shot action
 * @param markers Marker list
 * @param started Recording start time
 */
async function runAction(
  page: Page,
  baseUrl: string,
  action: ShotAction,
  markers: CaptureMarker[],
  started: number,
): Promise<void>
{
  if (action.op === "goto")
  {
    await page.goto(new URL(action.path || "/", baseUrl).toString(), { waitUntil: "networkidle" });
    await page.addStyleTag({
      content: ".top, main { width: min(1760px, calc(100% - 3rem)); } .camera-stage { min-height: 460px; }",
    });
    return;
  }
  if (action.op === "click")
  {
    await page.locator(requiredSelector(action)).click();
    return;
  }
  if (action.op === "fill")
  {
    await page.locator(requiredSelector(action)).fill(action.value || "");
    return;
  }
  if (action.op === "scroll")
  {
    await page.locator(requiredSelector(action)).scrollIntoViewIfNeeded();
    return;
  }
  if (action.op === "setInputFiles")
  {
    const file = action.file ? join(import.meta.dirname, "..", action.file) : "";
    await page.locator(requiredSelector(action)).setInputFiles(file);
    return;
  }
  if (action.op === "waitMs")
  {
    await page.waitForTimeout(action.timeoutMs ?? 1000);
    return;
  }
  if (action.op === "mark")
  {
    markers.push({ name: action.name || "mark", tMs: Date.now() - started });
    return;
  }
  if (action.op === "waitFor")
  {
    await waitForAction(page, action);
    return;
  }
  if (action.op === "ensureLastLook")
  {
    await ensureLastLook(page);
    return;
  }
  throw new Error(`Unknown shot action: ${action.op}`);
}

/**
 * @brief Wait until a selector matches the requested text or visibility.
 * @param page Playwright page
 * @param action Shot action
 */
async function waitForAction(page: Page, action: ShotAction): Promise<void>
{
  const selector = requiredSelector(action);
  const timeout = action.timeoutMs ?? 10000;
  const locator = page.locator(selector).first();
  try
  {
    if (action.visible)
    {
      await locator.waitFor({ state: "visible", timeout });
    }
    else
    {
      await locator.waitFor({ state: "attached", timeout });
    }
    if (action.text)
    {
      await page.waitForFunction(
        ({ sel, text }) => (document.querySelector(sel)?.textContent || "").includes(text),
        { sel: selector, text: action.text },
        { timeout },
      );
    }
    if (action.notText !== undefined)
    {
      await page.waitForFunction(
        ({ sel, text }) =>
        {
          const value = document.querySelector(sel)?.textContent || "";
          return text === "" ? value.trim().length > 0 : !value.includes(text);
        },
        { sel: selector, text: action.notText },
        { timeout },
      );
    }
  }
  catch (error)
  {
    if (action.optional)
    {
      return;
    }
    throw error;
  }
}

/**
 * @brief Show the last-look card when a recorded replay does not open it.
 * @param page Playwright page
 */
async function ensureLastLook(page: Page): Promise<void>
{
  const look = page.locator("#last-look");
  if (await look.isVisible())
  {
    return;
  }
  await page.locator("#open-judges").click();
  await page.locator("#open-challenge").click();
  await page.locator("#preset-conflict").click();
  await page.locator("#run-challenge").click();
  await look.waitFor({ state: "visible", timeout: 15000 });
}

/**
 * @brief Read a required selector from a shot action.
 * @param action Shot action
 */
function requiredSelector(action: ShotAction): string
{
  if (!action.selector)
  {
    throw new Error(`Action ${action.op} needs a selector.`);
  }
  return action.selector;
}
