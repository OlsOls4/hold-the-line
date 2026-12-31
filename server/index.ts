import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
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
import { buildLedger } from "../src/shared/ledger";
import type { ApiStatus } from "../src/shared/types";
import { liveModeEnabled, remainingBudget, takeBudgetSlot } from "./gate";
import {
  createLiveSession,
  createTranscribeToken,
  extractDocument,
  isQuotaError,
  readApiKey,
  scoreSignals,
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
 */
async function main(): Promise<void>
{
  const vite = IS_PROD
    ? null
    : await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });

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
      sendJson(res, 500, { error: message });
    }
  });

  server.listen(PORT, "0.0.0.0", () =>
  {
    console.log(`Hold the Line listening on http://127.0.0.1:${PORT}`);
  });
}

/**
 * @brief Route API requests. The Gemini key never leaves this process.
 * @param req Incoming request
 * @param res Outgoing response
 * @param url Parsed URL
 */
async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void>
{
  if (req.method === "GET" && url.pathname === "/api/status")
  {
    sendJson(res, 200, buildStatus());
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

  if (req.method === "POST" && url.pathname === "/api/challenge")
  {
    await handleChallenge(req, res);
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

/**
 * @brief Report whether live Gemini calls can run.
 */
function buildStatus(): ApiStatus
{
  const key = readApiKey();
  const enabled = liveModeEnabled();
  if (!enabled)
  {
    return {
      liveAvailable: false,
      liveModeEnabled: false,
      reason: "live_disabled",
      message:
        "Public Gemini calls are off. Replay and typed challenge checks still work. Live mode stays gated until Paid Services billing is enabled.",
      preferredLiveModel: LIVE_MODEL_DUPLEX,
      transcribeModel: TRANSCRIBE_LIVE_MODEL,
      documentModel: DOCUMENT_MODEL,
      decisionModel: DECISION_MODEL,
      remainingBudget: remainingBudget(),
    };
  }
  if (!key)
  {
    return {
      liveAvailable: false,
      liveModeEnabled: true,
      reason: "missing_key",
      message:
        "Live mode is enabled, but no GEMINI_API_KEY is set. Replay still works.",
      preferredLiveModel: LIVE_MODEL_DUPLEX,
      transcribeModel: TRANSCRIBE_LIVE_MODEL,
      documentModel: DOCUMENT_MODEL,
      decisionModel: DECISION_MODEL,
      remainingBudget: remainingBudget(),
    };
  }
  return {
    liveAvailable: true,
    liveModeEnabled: true,
    reason: "ready",
    message: "Live transcription can start while the daily call budget lasts.",
    preferredLiveModel: LIVE_MODEL_DUPLEX,
    transcribeModel: TRANSCRIBE_LIVE_MODEL,
    documentModel: DOCUMENT_MODEL,
    decisionModel: DECISION_MODEL,
    remainingBudget: remainingBudget(),
  };
}

/**
 * @brief Refuse a Gemini call unless live mode, a key, and budget all allow it.
 * @param res Outgoing response
 */
function refuseGeminiCall(res: ServerResponse): boolean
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
  if (!takeBudgetSlot())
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
  if (refuseGeminiCall(res))
  {
    return;
  }
  const key = readApiKey();
  if (!key)
  {
    sendJson(res, 503, {
      error: "missing_key",
      message: "Live mode needs GEMINI_API_KEY on the server. Use Replay demo instead.",
    });
    return;
  }

  const ip = clientIp(req);
  if (!takeRateSlot(ip))
  {
    sendJson(res, 429, {
      error: "quota",
      message: "Too many live sessions from this network. Use Replay demo, or try again later.",
    });
    return;
  }

  try
  {
    const body = await readJson(req);
    const seedContext = typeof body.seedContext === "string" ? body.seedContext : "";
    const session = await createLiveSession(key, seedContext);
    sendJson(res, 200, session);
  }
  catch (error)
  {
    if (isQuotaError(error))
    {
      sendJson(res, 429, {
        error: "quota",
        message:
          "The free Gemini Live quota is used up for now. Replay demo still works. Daily quotas reset at midnight Pacific time.",
      });
      return;
    }
    sendJson(res, 502, {
      error: "live_failed",
      message: "Could not start a Live session. Replay demo still works.",
    });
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
    sendJson(res, 400, { error: "Document text is too long." });
    return;
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_BYTES)
  {
    sendJson(res, 400, { error: "Image is too large." });
    return;
  }

  const injectionHits = scanInjection(documentText);
  const key = readApiKey();
  if (!liveModeEnabled() || !key)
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
  if (!takeBudgetSlot())
  {
    sendJson(res, 429, {
      error: "quota",
      message: "Today's Gemini call budget is used up. The local injection scan still ran.",
      injectionHits,
      liveGemini: false,
    });
    return;
  }

  try
  {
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
    if (isQuotaError(error))
    {
      sendJson(res, 429, {
        error: "quota",
        message: "Document reading quota is used up. The local injection scan still ran.",
        injectionHits,
      });
      return;
    }
    sendJson(res, 502, {
      error: "document_failed",
      message: "Could not read the document with Gemini.",
      injectionHits,
    });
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
    sendJson(res, 400, { error: "Missing text." });
    return;
  }

  if (refuseGeminiCall(res))
  {
    return;
  }
  const key = readApiKey();
  if (!key)
  {
    sendJson(res, 503, {
      error: "missing_key",
      message: "Decision checks need GEMINI_API_KEY. Replay demo uses cached or placeholder meters.",
    });
    return;
  }

  try
  {
    const scores = await scoreSignals(key, text.slice(0, MAX_DOCUMENT_CHARS));
    sendJson(res, 200, { scores, model: DECISION_MODEL });
  }
  catch (error)
  {
    if (isQuotaError(error))
    {
      sendJson(res, 429, {
        error: "quota",
        message: "Decision quota is used up. Local signal checks still run.",
      });
      return;
    }
    sendJson(res, 502, { error: "decision_failed", message: "Decision checks failed." });
  }
}

/**
 * @brief Mint a transcription token when live Gemini calls are allowed.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleTranscribeToken(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  if (refuseGeminiCall(res))
  {
    return;
  }
  const key = readApiKey();
  if (!key)
  {
    sendJson(res, 503, { error: "missing_key", message: "Transcription needs GEMINI_API_KEY." });
    return;
  }
  const ip = clientIp(req);
  if (!takeRateSlot(ip))
  {
    sendJson(res, 429, {
      error: "quota",
      message: "Too many live sessions from this network. Use Replay instead.",
    });
    return;
  }
  try
  {
    const token = await createTranscribeToken(key);
    sendJson(res, 200, token);
  }
  catch (error)
  {
    if (isQuotaError(error))
    {
      sendJson(res, 429, {
        error: "quota",
        message: "Transcription quota is used up. Replay still works.",
      });
      return;
    }
    sendJson(res, 502, {
      error: "transcribe_failed",
      message: "Could not start live transcription. Replay still works.",
    });
  }
}

/**
 * @brief Run a typed challenge. Local ledger always runs. Gemini runs only when gated on.
 * @param req Incoming request
 * @param res Outgoing response
 */
async function handleChallenge(req: IncomingMessage, res: ServerResponse): Promise<void>
{
  const body = await readJson(req);
  const callerText = typeof body.callerText === "string" ? body.callerText : "";
  const documentText = typeof body.documentText === "string" ? body.documentText : "";
  const policyId = typeof body.policyId === "string" ? body.policyId : "bank";
  const imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64 : undefined;
  const imageMime = typeof body.imageMime === "string" ? body.imageMime : undefined;
  if (callerText.length > MAX_DOCUMENT_CHARS || documentText.length > MAX_DOCUMENT_CHARS)
  {
    sendJson(res, 400, { error: "Challenge text is too long." });
    return;
  }
  if (imageBase64 && imageBase64.length > MAX_IMAGE_BYTES)
  {
    sendJson(res, 400, { error: "Image is too large." });
    return;
  }

  const ledger = buildLedger(callerText, documentText, policyId);
  const key = readApiKey();
  if (!liveModeEnabled() || !key)
  {
    sendJson(res, 200, {
      ledger,
      liveGemini: false,
      source: "local",
      message:
        "Local evidence check. Visitor text was not sent to Gemini. Replay remains the labelled demo.",
    });
    return;
  }

  if (!takeBudgetSlot())
  {
    sendJson(res, 200, {
      ledger,
      liveGemini: false,
      source: "local",
      message: "Daily Gemini budget is used up. Showing the local evidence check.",
    });
    return;
  }

  try
  {
    const extraction = await extractDocument(key, documentText, imageBase64, imageMime);
    const combinedDocument = extraction.rawText || documentText;
    const geminiLedger = buildLedger(callerText, combinedDocument, policyId);
    sendJson(res, 200, {
      ledger: geminiLedger,
      extraction,
      liveGemini: true,
      source: "gemini",
      message: "Gemini read the document. The ledger still uses exact quotes.",
    });
  }
  catch (error)
  {
    sendJson(res, 200, {
      ledger,
      liveGemini: false,
      source: "local",
      message: isQuotaError(error)
        ? "Gemini quota is used up. Showing the local evidence check."
        : "Gemini could not read the document. Showing the local evidence check.",
    });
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
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req)
  {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 2_000_000)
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
 * @brief Best-effort client address for rate limiting.
 * @param req Incoming request
 */
function clientIp(req: IncomingMessage): string
{
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim())
  {
    return forwarded.split(",")[0]?.trim() || "unknown";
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
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

void main();
