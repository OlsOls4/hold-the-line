import { NO_WARNING_TEXT, SAFE_ACTION_TEXT } from "../shared/constants";
import { bindConfirmation, confirmationMatches } from "../shared/confirmation";
import { buildLedger, type LedgerResult } from "../shared/ledger";
import type { BoundConfirmation, EvalResultsFile } from "../shared/types";
import { playReplay, parseReplayRun, replayBanner, type ReplayEvent, type ReplayHandle } from "../replay/engine";
import { createLiveClient, type LiveClient } from "./live";
import { createTranscribeClient, type TranscribeClient } from "./transcribe";

const LETTER_TEXT = "Your Bank\n12 March\nAccount ending 4419\nBranch: Leeds";
const PHONE_TEXT = "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00";
const SUPPLIER_DOCUMENT = "Northline Supplies\nUpdated bank details\nSort code 00-00-00\nAccount 12345678";

let replay: ReplayHandle | null = null;
let live: LiveClient | null = null;
let transcribe: TranscribeClient | null = null;
let cameraStream: MediaStream | null = null;
let callerBuffer = "";
let documentBuffer = LETTER_TEXT;
let policyId = "bank";
let paymentConfirmation: BoundConfirmation | null = null;

/**
 * @brief Boot the See Through the Story UI.
 */
async function boot(): Promise<void>
{
  await loadReplayBanner("/fixtures/replay-demo.json");
  await loadLiveStatus();
  await loadEval();
  resetStage();

  required("play-replay").addEventListener("click", () =>
  {
    void startReplay("/fixtures/replay-demo.json", "bank");
  });
  required("play-supplier").addEventListener("click", () =>
  {
    void startReplay("/fixtures/replay-supplier.json", "supplier");
  });
  required("stop-replay").addEventListener("click", () =>
  {
    replay?.stop();
    setCaption("Replay stopped.");
  });
  required("run-challenge").addEventListener("click", () =>
  {
    void runChallenge();
  });
  required("apply-answer").addEventListener("click", () =>
  {
    void applyCallerAnswer();
  });
  required("challenge-photo").addEventListener("change", () =>
  {
    void previewPhoto();
  });
  required("start-listen").addEventListener("click", () =>
  {
    void startListen();
  });
  required("start-duplex").addEventListener("click", () =>
  {
    void startDuplex();
  });
  required("stop-live").addEventListener("click", () =>
  {
    void stopLive();
  });
  required("stop-payment").addEventListener("click", () =>
  {
    void stopMockPayment();
  });
  window.addEventListener("resize", drawLink);
}

/**
 * @brief Load the replay fixture banner without playing it.
 * @param path Fixture path
 */
async function loadReplayBanner(path: string): Promise<void>
{
  const run = await fetchReplay(path);
  const banner = required("replay-banner");
  banner.textContent = replayBanner(run);
  banner.classList.toggle("placeholder", run.kind === "placeholder");
}

/**
 * @brief Ask the server whether live Gemini calls can run.
 */
async function loadLiveStatus(): Promise<void>
{
  try
  {
    const response = await fetch("/api/status");
    const body = (await response.json()) as { message?: string };
    required("live-status").textContent = body.message || "Live status unknown.";
  }
  catch
  {
    required("live-status").textContent =
      "The token server is not reachable. Replay still works if the fixture can be loaded.";
  }
}

/**
 * @brief Load measured evaluation results, or the not-yet-run notice.
 */
async function loadEval(): Promise<void>
{
  const disclosure = required("eval-disclosure");
  const summary = required("eval-summary");
  const list = required("eval-scenarios");
  summary.replaceChildren();
  list.replaceChildren();

  const gemini = await readEvalFile("/fixtures/eval-results.json");
  const local = await readEvalFile("/fixtures/eval-local-results.json");
  const shown = gemini?.status === "measured" ? gemini : local;
  if (!shown || shown.status !== "measured")
  {
    disclosure.textContent =
      gemini?.disclosure ||
      "Evaluation has not been run. Numbers appear here only after a measured run on the disclosed synthetic scenarios.";
    return;
  }

  disclosure.textContent = shown.disclosure;
  addSummary(summary, "Scenarios", String(shown.scenarioCount));
  addSummary(summary, "True positives", formatCount(shown.truePositives));
  addSummary(summary, "False negatives", formatCount(shown.falseNegatives));
  addSummary(summary, "False alarms", formatCount(shown.falseAlarms));
  addSummary(summary, "True negatives", formatCount(shown.trueNegatives));
  for (const result of shown.results)
  {
    const item = document.createElement("li");
    item.textContent = `${result.id} · ${result.label} · ${result.flagged ? "warned" : "no warning"} · ${result.notes}`;
    list.appendChild(item);
  }
}

/**
 * @brief Play a labelled replay and drive the evidence ledger from its lines.
 * @param path Fixture path
 * @param nextPolicy Policy to apply
 */
async function startReplay(path: string, nextPolicy: string): Promise<void>
{
  replay?.stop();
  resetStage();
  policyId = nextPolicy;
  documentBuffer = nextPolicy === "supplier" ? SUPPLIER_DOCUMENT : LETTER_TEXT;
  const run = await fetchReplay(path);
  const banner = required("replay-banner");
  banner.textContent = replayBanner(run);
  banner.classList.toggle("placeholder", run.kind === "placeholder");
  required("camera-stage").scrollIntoView({ block: "center" });
  replay = playReplay(run, (event) =>
  {
    applyReplayEvent(event);
  });
}

/**
 * @brief Apply one replay event to the camera stage and ledger.
 * @param event Replay event
 */
function applyReplayEvent(event: ReplayEvent): void
{
  const view = event.payload?.view;
  if (view === "letter" || view === "phone" || view === "both")
  {
    showView(view);
  }
  if (typeof event.payload?.policyId === "string")
  {
    policyId = event.payload.policyId;
  }
  if (event.speaker === "caller" && event.text)
  {
    callerBuffer = `${callerBuffer}\n${event.text}`.trim();
    setCaption(`Caller: ${event.text}`);
  }
  else if (event.speaker === "user" && event.text)
  {
    setCaption(`You: ${event.text}`);
  }
  else if (event.text)
  {
    setCaption(event.text);
  }

  if (event.type === "contradiction")
  {
    documentBuffer = `${documentBuffer}\n${PHONE_TEXT}`;
    showQuotes(
      String(event.payload?.callerQuote || "this won't send any money"),
      String(event.payload?.documentQuote || "Confirm transfer"),
    );
  }

  if (event.type === "safe_step" && event.text)
  {
    required("verification-question").textContent = event.text;
  }

  if (event.payload?.showPayment === true)
  {
    showPaymentCard();
  }

  renderLedger(buildLedger(callerBuffer, documentBuffer, policyId));
}

/**
 * @brief Run a typed challenge. The server never sends visitor text to Gemini while live mode is off.
 */
async function runChallenge(): Promise<void>
{
  const callerText = (required("challenge-caller") as HTMLTextAreaElement).value;
  const documentText = (required("challenge-document") as HTMLTextAreaElement).value;
  policyId = (required("policy-select") as HTMLSelectElement).value;
  callerBuffer = callerText;
  documentBuffer = documentText;
  showView("both");
  const letterLine = required("letter-card").querySelector("p:nth-child(2)");
  if (letterLine)
  {
    letterLine.textContent = "Challenge document";
  }

  try
  {
    const response = await fetch("/api/challenge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        callerText,
        documentText,
        policyId,
        ...(await readChallengePhoto()),
      }),
    });
    const body = (await response.json()) as {
      ledger?: LedgerResult;
      message?: string;
      liveGemini?: boolean;
    };
    const ledger = body.ledger ?? buildLedger(callerText, documentText, policyId);
    renderLedger(ledger);
    required("challenge-status").textContent = body.message || "Challenge finished.";
    if (ledger.warning)
    {
      showPaymentCard();
    }
    const conflict = ledger.entries.find((entry) => entry.kind === "conflict");
    if (conflict)
    {
      showQuotes(conflict.callerQuote, conflict.documentQuote);
    }
    else
    {
      hideQuotes();
    }
  }
  catch
  {
    const ledger = buildLedger(callerText, documentText, policyId);
    renderLedger(ledger);
    required("challenge-status").textContent =
      "The server was unreachable. Ran the local evidence check in the browser.";
  }
}

/**
 * @brief Append the caller's answer and rebuild the ledger.
 */
async function applyCallerAnswer(): Promise<void>
{
  const answer = (required("challenge-answer") as HTMLTextAreaElement).value.trim();
  if (!answer)
  {
    required("challenge-status").textContent = "Type the caller's answer first.";
    return;
  }
  const callerField = required("challenge-caller") as HTMLTextAreaElement;
  callerField.value = `${callerField.value.trim()}\n${answer}`.trim();
  await runChallenge();
}

/**
 * @brief Read the optional challenge photo as base64.
 */
async function readChallengePhoto(): Promise<{ imageBase64?: string; imageMime?: string }>
{
  const input = required("challenge-photo") as HTMLInputElement;
  const file = input.files?.[0];
  if (!file)
  {
    return {};
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes)
  {
    binary += String.fromCharCode(byte);
  }
  return {
    imageBase64: btoa(binary),
    imageMime: file.type === "image/png" ? "image/png" : "image/jpeg",
  };
}

/**
 * @brief Show an uploaded photo on the camera stage.
 */
async function previewPhoto(): Promise<void>
{
  const input = required("challenge-photo") as HTMLInputElement;
  const file = input.files?.[0];
  const preview = required("upload-preview") as HTMLImageElement;
  if (!file)
  {
    preview.hidden = true;
    return;
  }
  preview.src = URL.createObjectURL(file);
  preview.hidden = false;
  required("challenge-status").textContent =
    "Photo shown on the camera view. Type or paste the visible text so the ledger can quote it. Gemini reads the image only when live mode is on.";
}

/**
 * @brief Start camera-first live transcription when the server gate allows it.
 */
async function startListen(): Promise<void>
{
  required("live-status").textContent = "Starting transcription…";
  transcribe = createTranscribeClient({
    onStatus: (text) =>
    {
      required("live-status").textContent = text;
    },
    onCaption: (text, interim) =>
    {
      setCaption(interim ? `Hearing: ${text}` : `Caller: ${text}`);
      if (!interim)
      {
        callerBuffer = `${callerBuffer}\n${text}`.trim();
        renderLedger(buildLedger(callerBuffer, documentBuffer, policyId));
      }
    },
    onError: (text) =>
    {
      required("live-status").textContent = text;
    },
  });
  try
  {
    cameraStream = await transcribe.start();
    attachCamera(cameraStream);
  }
  catch (error)
  {
    required("live-status").textContent =
      error instanceof Error ? error.message : "Could not start transcription.";
  }
}

/**
 * @brief Start the optional Duplex session. This is not the default path.
 */
async function startDuplex(): Promise<void>
{
  required("live-status").textContent = "Starting optional Duplex session…";
  live = createLiveClient({
    onStatus: (text) =>
    {
      required("live-status").textContent = text;
    },
    onCaption: (speaker, text) =>
    {
      setCaption(`${speaker}: ${text}`);
      if (speaker === "user" || speaker === "caller")
      {
        callerBuffer = `${callerBuffer}\n${text}`.trim();
        renderLedger(buildLedger(callerBuffer, documentBuffer, policyId));
      }
    },
    onToolEvent: (text) =>
    {
      setCaption(text);
    },
    onError: (text) =>
    {
      required("live-status").textContent = text;
    },
  });
  try
  {
    await live.start({ camera: true, seedContext: documentBuffer });
  }
  catch (error)
  {
    required("live-status").textContent =
      error instanceof Error ? error.message : "Could not start Duplex.";
  }
}

/**
 * @brief Stop live capture.
 */
async function stopLive(): Promise<void>
{
  await transcribe?.stop();
  await live?.stop();
  transcribe = null;
  live = null;
  cameraStream = null;
  const video = required("camera-video") as HTMLVideoElement;
  video.srcObject = null;
  video.hidden = true;
  required("live-status").textContent = "Live session stopped. Replay still works.";
}

/**
 * @brief Show the mock payment card with the exact action text.
 */
function showPaymentCard(): void
{
  const card = required("payment-card");
  card.hidden = false;
  required("payment-action").textContent = SAFE_ACTION_TEXT;
  required("payment-result").textContent = "";
  (required("payment-confirm") as HTMLInputElement).checked = false;
  paymentConfirmation = null;
}

/**
 * @brief Stop the mock payment only after a hash-bound confirmation of the exact action text.
 */
async function stopMockPayment(): Promise<void>
{
  const confirmed = (required("payment-confirm") as HTMLInputElement).checked;
  const actionText = required("payment-action").textContent || "";
  if (!confirmed)
  {
    required("payment-result").textContent = "Tick the box after reading the exact action text.";
    return;
  }
  paymentConfirmation = await bindConfirmation(actionText);
  const matches = await confirmationMatches(paymentConfirmation, SAFE_ACTION_TEXT);
  if (!matches || actionText !== SAFE_ACTION_TEXT)
  {
    required("payment-result").textContent = "The action text changed. The payment was not confirmed.";
    return;
  }
  required("payment-result").textContent =
    "Mock payment stopped. Hang up and call 159, or Report Fraud. No money was sent.";
}

/**
 * @brief Render the evidence ledger. Never shows a green safe state.
 * @param ledger Ledger result
 */
function renderLedger(ledger: LedgerResult): void
{
  const list = required("ledger");
  list.replaceChildren();
  required("status-line").textContent = ledger.statusLine || NO_WARNING_TEXT;
  required("verification-question").textContent = ledger.verificationQuestion;
  const warning = required("silent-warning");
  if (ledger.warning)
  {
    warning.hidden = false;
    warning.textContent = ledger.warning;
  }
  else
  {
    warning.hidden = true;
  }

  if (ledger.entries.length === 0)
  {
    const item = document.createElement("li");
    item.textContent = NO_WARNING_TEXT;
    list.appendChild(item);
    return;
  }

  for (const entry of ledger.entries)
  {
    const item = document.createElement("li");
    const caller = entry.callerQuote ? `Caller: “${entry.callerQuote}”` : "Caller: —";
    const documentQuote = entry.documentQuote ? `Document: “${entry.documentQuote}”` : "Document: —";
    item.textContent = `${entry.explanation} ${caller} ↔ ${documentQuote}`;
    if (entry.kind === "conflict")
    {
      item.classList.add("link-copy");
    }
    list.appendChild(item);
  }
}

/**
 * @brief Show the letter, phone screen, or both on the camera stage.
 * @param view Which props to show
 */
function showView(view: "letter" | "phone" | "both"): void
{
  required("letter-card").hidden = view === "phone";
  required("phone-card").hidden = view === "letter";
}

/**
 * @brief Overlay the two quotes and draw the red link.
 * @param callerQuote Exact caller quote
 * @param documentQuote Exact document or screen quote
 */
function showQuotes(callerQuote: string, documentQuote: string): void
{
  required("quote-caller").hidden = false;
  required("quote-document").hidden = false;
  required("caller-quote-text").textContent = callerQuote;
  required("document-quote-text").textContent = documentQuote;
  required("link-line").hidden = false;
  drawLink();
}

/**
 * @brief Hide quote overlays.
 */
function hideQuotes(): void
{
  required("quote-caller").hidden = true;
  required("quote-document").hidden = true;
  required("link-line").hidden = true;
}

/**
 * @brief Draw the red link between the two quote boxes.
 */
function drawLink(): void
{
  const stage = required("camera-stage").getBoundingClientRect();
  const left = required("quote-caller").getBoundingClientRect();
  const right = required("quote-document").getBoundingClientRect();
  const line = required("link-stroke");
  line.setAttribute("x1", String(left.right - stage.left));
  line.setAttribute("y1", String(left.top + left.height / 2 - stage.top));
  line.setAttribute("x2", String(right.left - stage.left));
  line.setAttribute("y2", String(right.top + right.height / 2 - stage.top));
}

/**
 * @brief Attach a camera stream to the stage.
 * @param stream Camera stream
 */
function attachCamera(stream: MediaStream): void
{
  const video = required("camera-video") as HTMLVideoElement;
  video.srcObject = stream;
  video.hidden = false;
  void video.play();
}

/**
 * @brief Reset the stage before a new replay.
 */
function resetStage(): void
{
  callerBuffer = "";
  documentBuffer = LETTER_TEXT;
  hideQuotes();
  required("silent-warning").hidden = true;
  required("payment-card").hidden = true;
  required("letter-card").hidden = false;
  required("phone-card").hidden = true;
  required("ledger").replaceChildren();
  required("status-line").textContent = NO_WARNING_TEXT;
  setCaption("Captions appear here. Warnings stay silent and large.");
}

/**
 * @brief Set the caption line.
 * @param text Caption text
 */
function setCaption(text: string): void
{
  required("caption-line").textContent = text;
}

/**
 * @brief Fetch and validate a replay fixture.
 * @param path Fixture path
 */
async function fetchReplay(path: string)
{
  const response = await fetch(path);
  return parseReplayRun(await response.json());
}

/**
 * @brief Read an evaluation fixture if it exists.
 * @param path Fixture path
 */
async function readEvalFile(path: string): Promise<EvalResultsFile | null>
{
  try
  {
    const response = await fetch(path);
    if (!response.ok)
    {
      return null;
    }
    return (await response.json()) as EvalResultsFile;
  }
  catch
  {
    return null;
  }
}

/**
 * @brief Add one evaluation summary cell.
 * @param root Summary list
 * @param label Cell label
 * @param value Cell value
 */
function addSummary(root: HTMLElement, label: string, value: string): void
{
  const cell = document.createElement("div");
  const dt = document.createElement("dt");
  const dd = document.createElement("dd");
  dt.textContent = label;
  dd.textContent = value;
  cell.append(dt, dd);
  root.appendChild(cell);
}

/**
 * @brief Format a nullable count.
 * @param value Count or null
 */
function formatCount(value: number | null): string
{
  return value === null ? "not measured" : String(value);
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
