import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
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
  const only = requestedSessions();
  try
  {
    for (const session of shot.sessions)
    {
      if (only && !only.has(session.id))
      {
        results.push(await readSavedCapture(session.id));
        continue;
      }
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
  await installDemoCursor(page);
  await installDemoScrollPad(page);
  if (session.enlargeDocument)
  {
    await enlargeDemoDocument(page);
  }
  if (session.compactLayout)
  {
    await compactDemoLayout(page);
  }
  if (session.bankFrame)
  {
    await frameBankVerdict(page);
  }
  const started = Date.now();
  const markers: CaptureMarker[] = [];
  const baseUrl = session.baseUrl || shot.baseUrl;
  let failure: unknown;
  try
  {
    for (const action of session.actions)
    {
      await runAction(page, baseUrl, action, markers, started);
      if (session.enlargeDocument)
      {
        await enlargeDemoDocument(page);
      }
      if (session.compactLayout)
      {
        await compactDemoLayout(page);
      }
      if (session.bankFrame)
      {
        await frameBankVerdict(page);
      }
    }
  }
  catch (error)
  {
    failure = error;
  }
  const video = page.video();
  await context.close();
  const videoPath = video ? await video.path() : "";
  if (!videoPath)
  {
    throw new Error(`Session ${session.id} produced no video.`);
  }
  await writeFile(join(WORK, `${session.id}.markers.json`), `${JSON.stringify(markers, null, 2)}\n`);
  if (failure)
  {
    throw failure;
  }
  return { sessionId: session.id, videoPath, markers };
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
    await installDemoCursor(page);
    await installDemoScrollPad(page);
    return;
  }
  if (action.op === "click")
  {
    const locator = page.locator(requiredSelector(action));
    await moveToLocator(page, locator);
    await showClickRipple(page);
    await locator.click();
    await page.waitForTimeout(220);
    return;
  }
  if (action.op === "fill")
  {
    const locator = page.locator(requiredSelector(action));
    await moveToLocator(page, locator);
    await locator.click();
    await locator.fill("");
    const value = action.value || "";
    await locator.pressSequentially(value, { delay: value.length > 80 ? 12 : 28 });
    return;
  }
  if (action.op === "scroll")
  {
    if (action.value)
    {
      await page.evaluate((amount) => window.scrollBy(0, Number(amount)), action.value);
      await page.waitForTimeout(250);
      return;
    }
    await smoothScrollTo(page, requiredSelector(action));
    return;
  }
  if (action.op === "drift")
  {
    await driftPointer(page, action.timeoutMs ?? 4000);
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

/**
 * @brief Draw a visible pointer so the recording shows movement.
 * @param page Playwright page
 */
async function installDemoCursor(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    if (document.getElementById("demo-cursor"))
    {
      return;
    }
    const cursor = document.createElement("div");
    cursor.id = "demo-cursor";
    cursor.setAttribute("aria-hidden", "true");
    cursor.style.cssText = [
      "position:fixed",
      "left:0",
      "top:0",
      "width:28px",
      "height:28px",
      "border:3px solid #1c1915",
      "border-radius:50%",
      "background:rgba(224,161,74,0.95)",
      "pointer-events:none",
      "z-index:2147483647",
      "transform:translate(-50%,-50%)",
      "box-shadow:0 0 0 2px rgba(141,36,28,0.35)",
    ].join(";");
    document.body.appendChild(cursor);
    window.addEventListener("mousemove", (event) =>
    {
      cursor.style.left = `${event.clientX}px`;
      cursor.style.top = `${event.clientY}px`;
    });
  });
}

/**
 * @brief Session ids named by CAPTURE_SESSIONS, or null to record every session.
 */
function requestedSessions(): Set<string> | null
{
  const raw = process.env.CAPTURE_SESSIONS?.trim();
  if (!raw)
  {
    return null;
  }
  return new Set(raw.split(",").map((item) => item.trim()).filter((item) => item.length > 0));
}

/**
 * @brief Reuse the latest recording and markers for a session that is not being recaptured.
 * @param sessionId Session id
 */
async function readSavedCapture(sessionId: string): Promise<CaptureResult>
{
  const rawDir = join(WORK, "raw", sessionId);
  const names = (await readdir(rawDir)).filter((name) => name.endsWith(".webm"));
  const first = names[0];
  if (!first)
  {
    throw new Error(`No saved capture for session ${sessionId}.`);
  }
  let videoPath = join(rawDir, first);
  let newest = 0;
  for (const name of names)
  {
    const path = join(rawDir, name);
    const info = await stat(path);
    if (info.mtimeMs >= newest)
    {
      newest = info.mtimeMs;
      videoPath = path;
    }
  }
  const markerRaw = await readFile(join(WORK, `${sessionId}.markers.json`), "utf8");
  const markers = JSON.parse(markerRaw) as CaptureMarker[];
  return { sessionId, videoPath, markers };
}

/**
 * @brief Tighten the live check so the headline, elapsed seconds and evidence rows stay in frame.
 * @param page Playwright page
 */
async function compactDemoLayout(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    if (!document.getElementById("demo-compact-layout"))
    {
      const style = document.createElement("style");
      style.id = "demo-compact-layout";
      style.textContent = [
        ".mast { display: none !important; }",
        "main { padding-top: 0.35rem !important; }",
        "#verdict-headline { margin-top: 0.15rem !important; }",
        ".early-line { margin-bottom: 0.3rem !important; }",
        ".provisional-note { margin-bottom: 0.3rem !important; }",
        "#elapsed-line { margin-bottom: 0.3rem !important; }",
        "#verdict-headline { font-size: 2.15rem !important; }",
        "#verdict-page-text { font-size: 1.1rem !important; line-height: 1.28 !important; padding: 0.45rem 0.7rem !important; }",
        ".mismatches { margin: 0.25rem 0 !important; }",
        ".mismatches li { margin: 0 0 0.28rem !important; padding: 0.18rem 0 0.18rem 0.65rem !important; font-size: 0.98rem !important; }",
        ".caller-beside { margin-top: 0.2rem !important; }",
      ].join("\n");
      document.head.appendChild(style);
    }
    for (const paragraph of document.querySelectorAll("#screen-verdict p"))
    {
      if ((paragraph.textContent || "").includes("usually takes"))
      {
        paragraph.setAttribute("hidden", "true");
      }
    }
  });
}

/**
 * @brief Keep the bank header and the Confirm heading in frame, with a larger phone.
 * @param page Playwright page
 */
async function frameBankVerdict(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    if (!document.getElementById("demo-bank-frame"))
    {
      const style = document.createElement("style");
      style.id = "demo-bank-frame";
      style.textContent = [
        ".mast { padding-top: 0.45rem !important; padding-bottom: 0.2rem !important; }",
        ".screen { padding-top: 0.55rem !important; padding-bottom: 0.4rem !important; }",
        "h1 { margin-bottom: 0.25rem !important; font-size: 2.35rem !important; }",
        ".lede { margin-bottom: 0.45rem !important; }",
        ".elapsed-line { margin-bottom: 0.25rem !important; }",
        ".warning { margin: 0.35rem 0 !important; padding: 0.35rem 0 !important; }",
        ".verdict-evidence { margin-top: 0.35rem !important; }",
        ".verdict-lower { margin-top: 0.45rem !important; }",
        "#last-look-heading { margin-top: 0.2rem !important; }",
      ].join("\n");
      document.head.appendChild(style);
    }
    const image = document.getElementById("verdict-image");
    if (image)
    {
      image.style.minWidth = "26rem";
      image.style.width = "26rem";
      image.style.maxHeight = "30rem";
    }
  });
}

/**
 * @brief Enlarge the poisoned-letter text so both lines stay readable.
 * @param page Playwright page
 */
async function enlargeDemoDocument(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    const slip = document.getElementById("verdict-page-text");
    if (slip)
    {
      slip.style.fontSize = "1.35rem";
      slip.style.lineHeight = "1.35";
      slip.style.padding = "0.8rem 1rem";
      slip.style.maxWidth = "36rem";
      slip.style.fontWeight = "700";
      slip.style.whiteSpace = "pre-wrap";
    }
    for (const id of ["verdict-image", "document-image"])
    {
      const image = document.getElementById(id);
      if (image)
      {
        image.style.minWidth = "22rem";
        image.style.maxHeight = "26rem";
        image.style.width = "22rem";
      }
    }
    const early = document.getElementById("early-line");
    if (early)
    {
      early.style.fontSize = "1.55rem";
    }
    const elapsed = document.getElementById("elapsed-line");
    if (elapsed)
    {
      elapsed.style.fontSize = "1.45rem";
    }
    const mismatches = document.getElementById("verdict-mismatches");
    if (mismatches)
    {
      mismatches.style.fontSize = "1.05rem";
    }
  });
}

/**
 * @brief Draw a short click ripple at the current pointer.
 * @param page Playwright page
 */
async function showClickRipple(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    const cursor = document.getElementById("demo-cursor");
    if (!cursor)
    {
      return;
    }
    const ripple = document.createElement("div");
    ripple.setAttribute("aria-hidden", "true");
    ripple.style.cssText = [
      "position:fixed",
      `left:${cursor.style.left || "0"}`,
      `top:${cursor.style.top || "0"}`,
      "width:18px",
      "height:18px",
      "border:3px solid #8d241c",
      "border-radius:50%",
      "pointer-events:none",
      "z-index:2147483646",
      "transform:translate(-50%,-50%)",
      "opacity:0.95",
    ].join(";");
    ripple.style.transition = "width 420ms linear, height 420ms linear, opacity 420ms linear";
    document.body.appendChild(ripple);
    window.requestAnimationFrame(() =>
    {
      ripple.style.width = "64px";
      ripple.style.height = "64px";
      ripple.style.opacity = "0";
    });
    window.setTimeout(() =>
    {
      ripple.remove();
    }, 450);
  });
  await page.waitForTimeout(180);
}

/**
 * @brief Add capture-only page length so a section heading can sit at the top of the frame.
 * @param page Playwright page
 */
async function installDemoScrollPad(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    if (document.getElementById("demo-scroll-pad"))
    {
      return;
    }
    const pad = document.createElement("div");
    pad.id = "demo-scroll-pad";
    pad.setAttribute("aria-hidden", "true");
    pad.style.height = "90vh";
    document.body.appendChild(pad);
  });
}

/**
 * @brief Move the pointer onto a control before acting.
 * @param page Playwright page
 * @param locator Target control
 */
async function moveToLocator(page: Page, locator: ReturnType<Page["locator"]>): Promise<void>
{
  const box = await locator.boundingBox();
  if (!box)
  {
    return;
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
}

/**
 * @brief Scroll a heading to the top of the frame in small steps.
 * @param page Playwright page
 * @param selector Heading or section selector
 */
async function smoothScrollTo(page: Page, selector: string): Promise<void>
{
  const target = await page.locator(selector).evaluate((element, sel) =>
  {
    const headingTop = element.getBoundingClientRect().top;
    let top = headingTop;
    if (sel === "#last-look-heading")
    {
      const mismatches = document.querySelector("#verdict-mismatches");
      if (mismatches)
      {
        top = Math.min(top, mismatches.getBoundingClientRect().top);
      }
    }
    return Math.max(0, window.scrollY + top - 24);
  }, selector);
  const start = await page.evaluate(() => window.scrollY);
  const steps = 16;
  for (let index = 1; index <= steps; index += 1)
  {
    const y = Math.round(start + ((target - start) * index) / steps);
    await page.evaluate((next) => window.scrollTo(0, next), y);
    await page.waitForTimeout(45);
  }
  await uncutTopRow(page);
}

/**
 * @brief If a mismatch row is cut at the top of the frame, scroll so the row starts fully.
 * @param page Playwright page
 */
async function uncutTopRow(page: Page): Promise<void>
{
  await page.evaluate(() =>
  {
    const rows = [...document.querySelectorAll("#verdict-headline, #eval-heading, #verdict-mismatches li, #eval-table tr")];
    for (const row of rows)
    {
      const rect = row.getBoundingClientRect();
      if (rect.top < 20 && rect.bottom > 20)
      {
        window.scrollBy(0, rect.top - 24);
        break;
      }
    }
  });
}

/**
 * @brief Keep the pointer moving so a held shot does not freeze.
 * @param page Playwright page
 * @param durationMs How long to drift
 */
async function driftPointer(page: Page, durationMs: number): Promise<void>
{
  const started = Date.now();
  let step = 0;
  while (Date.now() - started < durationMs)
  {
    const x = 520 + Math.round(Math.sin(step / 4) * 360);
    const y = 320 + Math.round(Math.cos(step / 5) * 180);
    await page.mouse.move(x, y, { steps: 6 });
    step += 1;
    await page.waitForTimeout(140);
  }
}
