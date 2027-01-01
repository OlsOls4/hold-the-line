import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DECISION_MODEL,
  DOCUMENT_MODEL,
  LIVE_MODEL_DUPLEX,
  MAX_DOCUMENT_CHARS,
  MAX_IMAGE_BYTES,
  SESSION_RATE_LIMIT,
  SESSION_RATE_WINDOW_MS,
  TRANSCRIBE_LIVE_MODEL,
} from "../src/shared/constants";
import { scanInjection } from "../src/shared/injection";
import type { ApiStatus, PaymentAction } from "../src/shared/types";
import { analysisWarned, runAnalysis } from "./analyse";
import { localFallbackAnalysis, provisionalEvidence } from "../src/shared/analysis";
import { confirmPaymentLook, openPaymentLook } from "./looks";
import { dailyBudget, liveModeEnabled, remainingBudget, takeBudgetSlots } from "./gate";
import {
  createLiveSession,
  createTranscribeToken,
  extractDocument,
  isQuotaError,
  readApiKey,
  scoreSignalsDetailed,
  setGeminiAttemptHook,
  speakDemoLine,
} from "./gemini";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const IS_PROD = process.env.NODE_ENV === "production";

interface RateBucket
{
  count: number;
  resetAt: number;
}

const SESSION_BUCKETS = new Map<string, RateBucket>();

/**
 * @brief Start the Hold the Line server.
 * @param port Port to bind
 */
export async function startHoldServer(port = PORT): Promise<Server>
{
  setGeminiAttemptHook(async () =>
  {
    const allowed = await takeBudgetSlots(1);
    if (!allowed)
    {
      throw new Error("quota");
    }
  });

  const vite = IS_PROD
    ? null
    : await createViteServer();

  const server = createServer(async (req, res) =>
  {
    try
    {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/"))
      {
        await handleApi(req, res, url);
        return;
      }

      if (vite)
      {
        vite.middlewares(req, res, () =>
        {
          sendJson(res, 404, { error: "Not found" });
        });
        return;
      }

      await serveStatic(url.pathname, res);
    }
    catch (error)
    {
      const message = error instanceof Error ? error.message : "Server error";
      sendJson(res, 500, { error: "server_error", message });
    }
  });

  await new Promise<void>((resolve) =>
  {
    server.listen(port, "0.0.0.0", () =>
    {
      console.log(`Hold the Line listening on http://127.0.0.1:${port}`);
      resolve();
    });
  });
  return server;
}

/**
 * @brief Route API requests. The Gemini key never leaves this process.
 * @param req Incoming request
 * @param res Outgoing response
 * @param url Parsed URL
 */
export async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void>
{
  if (req.method === "GET" && (url.pathname === "/api/status" || url.pathname === "/api/health"))
  {
    sendJson(res, 200, await buildStatus());
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/live/session")
  {
    await handleLiveSession(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/document")
  {
    await handleDocument(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/decisions")
  {
    await handleDecisions(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/transcribe/token")
  {
    await handleTranscribeToken(req, res);
    return;
  }

  if (req.method === "POST" && (url.pathname === "/api/challenge" || url.pathname === "/api/analyse"))
  {
    await handleAnalyse(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/analyse-stream")
  {
    await handleAnalyseStream(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/narrate")
  {
    await handleNarrate(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/look")
  {
    await handleOpenLook(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/confirm")
  {
    await handleConfirmLook(req, res);
    return;
  }

  sendJson(res, 404, { error: "not_found", message: "Not found." });
}

/**
 * @brief Serve one published-host API request through the shared handlers.
 * @param req Incoming request
 * @param res Outgoing response
 */
export async function handlePublishedApi(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void>
{
  process.env.HOLD_PUBLISHED_RUNTIME = "1";
  setGeminiAttemptHook(async () =>
  {
    const allowed = await takeBudgetSlots(1);
    if (!allowed)
    {
      throw new Error("quota");
    }
  });
  const host = req.headers.host || "localhost";
  const url = new URL(req.url || "/", `https://${host}`);
  if (!url.pathname.startsWith("/api/") && url.pathname !== "/api")
  {
    url.pathname = `/api${url.pathname === "/" ? "" : url.pathname}`;
  }
  try
  {
    await handleApi(req, res, url);
  }
  catch (error)
  {
    const message = error instanceof Error ? error.message : "Server error";
    sendJson(res, 500, { error: "server_error", message });
  }
}

/**
 * @brief Report whether live Gemini calls can run.
 */
async function buildStatus(): Promise<ApiStatus>
{
  const key = readApiKey();
  const enabled = liveModeEnabled();
  const remaining = await remainingBudget();
  if (!enabled)
  {
    return statusBody(false, false, "live_disabled", remaining,
      "Public Gemini calls are off. Replay and typed challenge checks still work. Live mode stays gated until Paid Services billing is enabled.");
  }
  if (!key)
  {
    return statusBody(false, true, "missing_key", remaining,
      "Live mode is enabled, but no GEMINI_API_KEY is set. Replay still works.");
  }
  if (remaining <= 0 || dailyBudget() <= 0)
  {
    return statusBody(false, true, "quota", remaining,
      "Today's Gemini call budget is used up. Replay and the labelled local fallback still work.");
  }
  return statusBody(true, true, "ready", remaining,
    "Live transcription and document checks can start while the daily call budget lasts.");
}

/**
 * @brief Build a status payload.
 * @param liveAvailable Whether a live call can start
 * @param enabled Whether the live flag is on
 * @param reason Status reason
 * @param remaining Remaining budget
 * @param message Human-readable status
 */
function statusBody(
  liveAvailable: boolean,
  enabled: boolean,
  reason: ApiStatus["reason"],
  remaining: number,
  message: string,
): ApiStatus
{
  return {
    liveAvailable,
    liveModeEnabled: enabled,
    reason,
    message,
    preferredLiveModel: LIVE_MODEL_DUPLEX,
    transcribeModel: TRANSCRIBE_LIVE_MODEL,
    documentModel: DOCUMENT_MODEL,
    decisionModel: DECISION_MODEL,
    remainingBudget: remaining,
  };
}

/**
 * @brief Refuse a Gemini call unless live mode, a key, rate limit and budget allow it.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function refuseGeminiCall(req: IncomingMessage, res: ServerResponse): Promise<boolean>
{
  if (!liveModeEnabled())
  {
    sendJson(res, 403, {
      error: "live_disabled",
      message:
        "Public Gemini calls are off. Use Replay, or type a fictional challenge. Visitor input is not sent to Gemini.",
    });
    return true;
  }
  if (!readApiKey())
  {
    sendJson(res, 503, {
      error: "missing_key",
      message: "Live mode needs GEMINI_API_KEY on the server. Replay still works.",
    });
    return true;
  }
  const ip = clientIp(req);
  if (!takeRateSlot(ip))
  {
    sendJson(res, 429, {
      error: "quota",
      message: "Too many live requests from this network. Use Replay, or try again later.",
    });
    return true;
  }
  if ((await remainingBudget()) <= 0)
  {
    sendJson(res, 429, {
      error: "quota",
      message: "Today's Gemini call budget is used up. Replay still works.",
    });
    return true;
  }
  return false;
}

/**
 * @brief Mint an ephemeral Live token for the browser.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleLiveSession(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  if (await refuseGeminiCall(req, res))
  {
    return;
  }

  try
  {
    const body = await readJson(req);
    const seedContext = typeof body.seedContext === "string" ? body.seedContext : "";
    if (seedContext.length > MAX_DOCUMENT_CHARS)
    {
      sendJson(res, 400, { error: "invalid", message: "Seed context is too long." });
      return;
    }
    const key = readApiKey();
    if (!key)
    {
      sendJson(res, 503, { error: "missing_key", message: "Live mode needs GEMINI_API_KEY." });
      return;
    }
    const session = await createLiveSession(key, seedContext);
    sendJson(res, 200, session);
  }
  catch (error)
  {
    sendGeminiFailure(res, error, "live_failed", "Could not start a Live session. Replay demo still works.");
  }
}

/**
 * @brief Read a document with Helium and run the local injection scan.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleDocument(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const documentText = typeof body.documentText === "string" ? body.documentText : "";
  const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : undefined;
  const imageMime = typeof body.imageMime === "string" ? body.imageMime : undefined;

  if (documentText.length > MAX_DOCUMENT_CHARS)
  {
    sendJson(res, 400, { error: "invalid", message: "Document text is too long." });
    return;
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_BYTES)
  {
    sendJson(res, 400, { error: "invalid", message: "Image is too large." });
    return;
  }

  const injectionHits = scanInjection(documentText);
  if (!liveModeEnabled() || !readApiKey())
  {
    sendJson(res, 200, {
      extraction: {
        sender: "",
        summary: documentText.slice(0, 280),
        claims: [],
        rawText: documentText,
        source: "user",
      },
      injectionHits,
      liveGemini: false,
      message:
        "Gemini document reading is off. Showing the document as given. The local injection scan still ran.",
    });
    return;
  }
  if (await refuseGeminiCall(req, res))
  {
    return;
  }

  try
  {
    const key = readApiKey();
    if (!key)
    {
      sendJson(res, 503, { error: "missing_key", message: "Document reading needs GEMINI_API_KEY." });
      return;
    }
    const extraction = await extractDocument(key, documentText, imageBase64, imageMime);
    const combined = `${documentText}\n${extraction.rawText}`;
    sendJson(res, 200, {
      extraction,
      injectionHits: scanInjection(combined),
      liveGemini: true,
    });
  }
  catch (error)
  {
    sendGeminiFailure(res, error, "document_failed", "Could not read the document with Gemini.");
  }
}

/**
 * @brief Score scam signals with Gemini Decision 2.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleDecisions(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const text = typeof body.text === "string" ? body.text : "";
  if (!text.trim())
  {
    sendJson(res, 400, { error: "invalid", message: "Missing text." });
    return;
  }
  if (text.length > MAX_DOCUMENT_CHARS)
  {
    sendJson(res, 400, { error: "invalid", message: "Decision text is too long." });
    return;
  }

  if (await refuseGeminiCall(req, res))
  {
    return;
  }
  const key = readApiKey();
  if (!key)
  {
    sendJson(res, 503, {
      error: "missing_key",
      message: "Decision checks need GEMINI_API_KEY.",
    });
    return;
  }

  try
  {
    const decided = await scoreSignalsDetailed(key, text);
    sendJson(res, 200, { scores: decided.scores, model: decided.model });
  }
  catch (error)
  {
    sendGeminiFailure(res, error, "decision_failed", "Decision checks failed.");
  }
}

/**
 * @brief Mint a transcription token when live Gemini calls are allowed.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleTranscribeToken(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  if (await refuseGeminiCall(req, res))
  {
    return;
  }
  const key = readApiKey();
  if (!key)
  {
    sendJson(res, 503, { error: "missing_key", message: "Transcription needs GEMINI_API_KEY." });
    return;
  }
  try
  {
    const token = await createTranscribeToken(key);
    sendJson(res, 200, token);
  }
  catch (error)
  {
    sendGeminiFailure(res, error, "transcribe_failed", "Could not start live transcription. Replay still works.");
  }
}

/**
 * @brief Run the shared analysis pipeline for challenge, live capture and eval.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleAnalyse(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const callerText = typeof body.callerText === "string" ? body.callerText : "";
  const documentText = typeof body.documentText === "string" ? body.documentText : "";
  const policyId = typeof body.policyId === "string" ? body.policyId : "bank";
  const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : undefined;
  const imageMime = typeof body.imageMime === "string" ? body.imageMime : undefined;
  if (!callerText.trim() && !documentText.trim() && !imageBase64)
  {
    sendJson(res, 400, { error: "invalid", message: "Add caller lines, document text, or a photo." });
    return;
  }
  if (callerText.length > MAX_DOCUMENT_CHARS || documentText.length > MAX_DOCUMENT_CHARS)
  {
    sendJson(res, 400, { error: "invalid", message: "Challenge text is too long." });
    return;
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_BYTES)
  {
    sendJson(res, 400, { error: "invalid", message: "Image is too large." });
    return;
  }

  if (liveModeEnabled() && readApiKey())
  {
    const ip = clientIp(req);
    if (!takeRateSlot(ip))
    {
      sendJson(res, 200, {
        analysis: localFallbackAnalysis(
          callerText,
          documentText,
          policyId,
          "Too many requests from this network.",
        ),
        liveGemini: false,
        message: "Too many requests from this network. Showing the labelled local fallback.",
      });
      return;
    }
  }

  const result = await runAnalysis({
    callerText,
    documentText,
    policyId,
    imageBase64,
    imageMime,
  });
  sendJson(res, 200, result);
}

/**
 * @brief Stream a local early-signs line, then Decision 2 and the full cross-check.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleAnalyseStream(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const callerText = typeof body.callerText === "string" ? body.callerText : "";
  const documentText = typeof body.documentText === "string" ? body.documentText : "";
  const policyId = typeof body.policyId === "string" ? body.policyId : "bank";
  const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : undefined;
  const imageMime = typeof body.imageMime === "string" ? body.imageMime : undefined;
  if (!callerText.trim() && !documentText.trim() && !imageBase64)
  {
    sendJson(res, 400, { error: "invalid", message: "Add caller lines, document text, or a photo." });
    return;
  }
  if (callerText.length > MAX_DOCUMENT_CHARS || documentText.length > MAX_DOCUMENT_CHARS)
  {
    sendJson(res, 400, { error: "invalid", message: "Challenge text is too long." });
    return;
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_BYTES)
  {
    sendJson(res, 400, { error: "invalid", message: "Image is too large." });
    return;
  }

  if (liveModeEnabled() && readApiKey())
  {
    const ip = clientIp(req);
    if (!takeRateSlot(ip))
    {
      sendJson(res, 200, {
        analysis: localFallbackAnalysis(
          callerText,
          documentText,
          policyId,
          "Too many requests from this network.",
        ),
        liveGemini: false,
        message: "Too many requests from this network. Showing the labelled local fallback.",
      });
      return;
    }
  }

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.flushHeaders();
  const localEarly = localEarlyLine(callerText, documentText, policyId);
  res.write(`event: early\ndata: ${JSON.stringify(localEarly)}\n\n`);
  const provisional = provisionalEvidence(callerText, documentText, policyId);
  res.write(`event: provisional\ndata: ${JSON.stringify(provisional)}\n\n`);
  const result = await runAnalysis(
    {
      callerText,
      documentText,
      policyId,
      imageBase64,
      imageMime,
    },
    (early) =>
    {
      res.write(`event: early\ndata: ${JSON.stringify(early)}\n\n`);
    },
    (evidence) =>
    {
      res.write(`event: evidence\ndata: ${JSON.stringify(evidence)}\n\n`);
    },
  );
  res.write(`event: final\ndata: ${JSON.stringify(result)}\n\n`);
  res.end();
}

/**
 * @brief Open a hash-bound last look for a specific payment action.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleOpenLook(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const look = await openPaymentLook({
    payee: typeof body.payee === "string" ? body.payee : "",
    amount: typeof body.amount === "string" ? body.amount : "",
    account: typeof body.account === "string" ? body.account : "",
  });
  sendJson(res, 200, look);
}

/**
 * @brief Confirm a last look only when payee, amount, account and nonce still match.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleConfirmLook(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const action: PaymentAction = {
    payee: typeof body.payee === "string" ? body.payee : "",
    amount: typeof body.amount === "string" ? body.amount : "",
    account: typeof body.account === "string" ? body.account : "",
    nonce: typeof body.nonce === "string" ? body.nonce : "",
    openedAt: typeof body.openedAt === "string" ? body.openedAt : "",
  };
  const result = await confirmPaymentLook(action);
  sendJson(res, result.ok ? 200 : 409, result);
}

/**
 * @brief Speak one short demo line. This route is only for rebuilding the demo narration.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleNarrate(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const key = readApiKey();
  if (!liveModeEnabled() || !key)
  {
    sendJson(res, 503, { error: "missing_key", message: "Narration needs the saved Gemini key." });
    return;
  }
  const body = await readJson(req);
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 240)
  {
    sendJson(res, 400, { error: "invalid", message: "Narration text must be between 1 and 240 characters." });
    return;
  }
  const ip = clientIp(req);
  if (!takeRateSlot(ip))
  {
    sendJson(res, 429, { error: "rate_limited", message: "Too many requests from this network." });
    return;
  }
  if (!(await takeBudgetSlots(1)))
  {
    sendJson(res, 429, { error: "quota", message: "Today's call budget is used up." });
    return;
  }
  try
  {
    const spoken = await speakDemoLine(key, text);
    sendJson(res, 200, spoken);
  }
  catch (error)
  {
    sendGeminiFailure(res, error, "narrate_failed", "Could not speak that line.");
  }
}

/**
 * @brief Serve the production Vite build.
 * @param pathname Request path
 * @param res Outgoing response
 */
async function serveStatic(pathname: string, res: ServerResponse): Promise<void>
{
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const relative = normalize(safePath).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(ROOT, "dist", relative);
  try
  {
    const data = await readFile(filePath);
    res.writeHead(200, { "content-type": contentType(filePath) });
    res.end(data);
  }
  catch
  {
    if (pathname.startsWith("/fixtures/") || pathname.startsWith("/samples/"))
    {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const index = await readFile(join(ROOT, "dist", "index.html"));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(index);
  }
}

/**
 * @brief Read and parse a JSON body with a size cap.
 * @param req Incoming request
 */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>>
{
  const preset = parsedRequestBody(req);
  if (preset)
  {
    return preset;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req)
  {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 2_500_000)
    {
      throw new Error("Request body too large.");
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0)
  {
    return {};
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
  {
    return {};
  }
  return parsed as Record<string, unknown>;
}

/**
 * @brief Write a JSON response.
 * @param res Outgoing response
 * @param status HTTP status
 * @param body Response body
 */
function sendJson(res: ServerResponse, status: number, body: unknown): void
{
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/**
 * @brief Send a Gemini failure without leaking internals.
 * @param res Outgoing response
 * @param error Thrown value
 * @param code Error code
 * @param message Public message
 */
function sendGeminiFailure(res: ServerResponse, error: unknown, code: string, message: string): void
{
  if (isQuotaError(error) || (error instanceof Error && error.message === "quota"))
  {
    sendJson(res, 429, {
      error: "quota",
      message: "The Gemini call budget or quota is used up. Replay still works.",
    });
    return;
  }
  sendJson(res, 502, { error: code, message });
}

/**
 * @brief Best-effort client address for rate limiting.
 * @param req Incoming request
 */
function clientIp(req: IncomingMessage): string
{
  if (process.env.TRUST_PROXY === "1")
  {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim())
    {
      return forwarded.split(",")[0]?.trim() || "unknown";
    }
  }
  return req.socket.remoteAddress || "unknown";
}

/**
 * @brief Allow a limited number of live sessions per address.
 * @param ip Client address
 */
function takeRateSlot(ip: string): boolean
{
  const now = Date.now();
  for (const [key, bucket] of SESSION_BUCKETS)
  {
    if (bucket.resetAt <= now)
    {
      SESSION_BUCKETS.delete(key);
    }
  }
  const current = SESSION_BUCKETS.get(ip);
  if (!current || current.resetAt <= now)
  {
    SESSION_BUCKETS.set(ip, { count: 1, resetAt: now + SESSION_RATE_WINDOW_MS });
    return true;
  }
  if (current.count >= SESSION_RATE_LIMIT)
  {
    return false;
  }
  current.count += 1;
  return true;
}

/**
 * @brief Map a file extension to a content type.
 * @param filePath File path
 */
function contentType(filePath: string): string
{
  switch (extname(filePath))
  {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

/**
 * @brief Load Vite only for local development.
 */
async function createViteServer(): Promise<{ middlewares: (req: IncomingMessage, res: ServerResponse, next: () => void) => void }>
{
  const { createServer: createVite } = await import("vite");
  return createVite({
    server: { middlewareMode: true },
    appType: "spa",
  });
}

/**
 * @brief Use a body the host already parsed, when the request stream is spent.
 * @param req Incoming request
 */
function parsedRequestBody(req: IncomingMessage): Record<string, unknown> | null
{
  const body = (req as IncomingMessage & { body?: unknown }).body;
  if (body && typeof body === "object" && !Array.isArray(body) && !Buffer.isBuffer(body))
  {
    return body as Record<string, unknown>;
  }
  if (typeof body === "string" && body.trim() !== "")
  {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
    {
      return parsed as Record<string, unknown>;
    }
  }
  return null;
}

/**
 * @brief Build an immediate local early-signs line while Gemini is still running.
 * @param callerText Caller transcript
 * @param documentText Document text
 * @param policyId Active policy
 */
function localEarlyLine(
  callerText: string,
  documentText: string,
  policyId: string,
): { line: string; flaggedSignals: string[]; elapsedMs: number; decisionModel: string }
{
  const local = localFallbackAnalysis(callerText, documentText, policyId, "Local early signs.");
  const warned = analysisWarned(local);
  return {
    line: warned
      ? "Early signs: the local check found a mismatch or unsafe request."
      : "Early signs: the local check has not flagged this yet. This does not mean the call is safe.",
    flaggedSignals: [],
    elapsedMs: 0,
    decisionModel: "local-early",
  };
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry)
{
  void startHoldServer();
}
