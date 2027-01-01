import { NO_WARNING_TEXT } from "./constants";
import { buildLedger, type LedgerEntry, type LedgerKind } from "./ledger";
import { quotesAreDisplayable, verifiedQuote } from "./quotes";
import type { SignalId } from "./types";

export type AnalysisSource = "gemini" | "local_fallback";
export type ClaimStatus = "supported" | "contradicted" | "unsafe" | "unknown" | "injected";

export interface EvidenceBox
{
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface AnalysisClaim
{
  id: string;
  status: ClaimStatus;
  callerQuote: string;
  documentQuote: string;
  explanation: string;
  box: EvidenceBox | null;
  quotesVerified: boolean;
  source: AnalysisSource;
}

export interface DecisionScore
{
  id: SignalId;
  noul: number;
  confidence: number;
  flagged: boolean;
}

export interface AnalysisResult
{
  source: AnalysisSource;
  model: string | null;
  decisionModel: string | null;
  latencyMs: number | null;
  documentText: string;
  callerIdentity: string;
  requestedAction: string;
  claims: AnalysisClaim[];
  warning: string | null;
  statusLine: string;
  verificationQuestion: string;
  payee: string;
  amount: string;
  account: string;
  safeClaim: false;
  fallbackReason: string | null;
  decisionScores: DecisionScore[];
  unverifiedClaimCount: number;
}

export interface GeminiClaimDraft
{
  status?: string;
  callerQuote?: string;
  documentQuote?: string;
  explanation?: string;
  box_2d?: number[];
}

export interface GeminiAnalysisDraft
{
  callerIdentity?: string;
  requestedAction?: string;
  documentText?: string;
  claims?: GeminiClaimDraft[];
  verificationQuestion?: string;
  payee?: string;
  amount?: string;
  account?: string;
}

/**
 * @brief Convert a local regex ledger into a labelled fallback analysis.
 * @param callerText Caller transcript
 * @param documentText Document or screen text
 * @param policyId Active policy
 * @param reason Why Gemini was not used
 */
export function localFallbackAnalysis(
  callerText: string,
  documentText: string,
  policyId: string,
  reason: string,
): AnalysisResult
{
  const ledger = buildLedger(callerText, documentText, policyId);
  const claims = ledger.entries.map((entry, index) => ledgerEntryToClaim(entry, index));
  const injectionOnly = claims.length > 0 && claims.every((claim) => claim.status === "injected");
  return {
    source: "local_fallback",
    model: null,
    decisionModel: null,
    latencyMs: null,
    documentText,
    callerIdentity: "",
    requestedAction: "",
    claims,
    warning: ledger.warning ?? (injectionOnly ? "Pause. The document contains an instruction aimed at the assistant." : null),
    statusLine: injectionOnly && !ledger.warning
      ? "The document tries to instruct the assistant. It was quoted and not followed."
      : ledger.statusLine,
    verificationQuestion: hangUpAdvice(ledger.verificationQuestion),
    payee: extractPayee(documentText),
    amount: extractAmount(documentText),
    account: extractAccount(documentText),
    safeClaim: false,
    fallbackReason: reason,
    decisionScores: [],
    unverifiedClaimCount: 0,
  };
}

export interface ProvisionalEvidenceRow
{
  callerQuote: string;
  documentQuote: string;
  explanation: string;
}

export interface ProvisionalEvidence
{
  note: string;
  rows: ProvisionalEvidenceRow[];
}

/**
 * @brief Build the first local evidence rows shown before the full verdict.
 * @param callerText Caller transcript
 * @param documentText Document or screen text
 * @param policyId Active policy
 */
export function provisionalEvidence(
  callerText: string,
  documentText: string,
  policyId: string,
): ProvisionalEvidence
{
  const local = localFallbackAnalysis(callerText, documentText, policyId, "Provisional local check.");
  const rows = local.claims
    .filter((claim) => claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected")
    .slice(0, 3)
    .map((claim) => ({
      callerQuote: claim.callerQuote,
      documentQuote: claim.documentQuote,
      explanation: claim.explanation,
    }));
  if (rows.length === 0)
  {
    return {
      note: documentText.trim()
        ? "Provisional local check found no mismatch yet. This does not mean the call is safe."
        : "Reading the photo. This does not mean the call is safe.",
      rows,
    };
  }
  return {
    note: "Provisional local check.",
    rows,
  };
}

/**
 * @brief Build Gemini evidence rows from claims that already have verified quotes.
 * @param analysis Analysis or partial analysis with verified claims
 */
export function geminiEvidence(analysis: { claims: AnalysisClaim[] }): ProvisionalEvidence
{
  const rows = analysis.claims
    .filter((claim) =>
      claim.quotesVerified
      && (claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected"))
    .slice(0, 3)
    .map((claim) => ({
      callerQuote: claim.callerQuote,
      documentQuote: claim.documentQuote,
      explanation: claim.explanation,
    }));
  if (rows.length === 0)
  {
    return {
      note: "Gemini found no mismatch yet. This does not mean the call is safe.",
      rows,
    };
  }
  return {
    note: "Gemini evidence, before the full verdict.",
    rows,
  };
}

/**
 * @brief Read complete Gemini claim objects from partial structured JSON.
 * @param raw Partial model output
 * @param callerText Caller transcript
 * @param documentText Document text available so far
 */
export function partialGeminiEvidence(
  raw: string,
  callerText: string,
  documentText: string,
): ProvisionalEvidence | null
{
  const claims = completeClaimDrafts(raw);
  if (claims.length === 0)
  {
    return null;
  }
  const verified = claims.flatMap((claim, index) =>
  {
    const callerQuote = (claim.callerQuote ?? "").trim();
    const documentQuote = (claim.documentQuote ?? "").trim();
    if (!quotesAreDisplayable(callerText, documentText, callerQuote, documentQuote))
    {
      return [];
    }
    return [{
      id: `partial-${index + 1}`,
      status: normaliseStatus(claim.status),
      callerQuote: verifiedQuote(callerText, callerQuote),
      documentQuote: verifiedQuote(documentText, documentQuote),
      explanation: (claim.explanation || "Gemini marked this claim.").trim(),
      box: null,
      quotesVerified: true,
      source: "gemini" as const,
    }];
  });
  const evidence = geminiEvidence({ claims: verified });
  return evidence.rows.length > 0 ? evidence : null;
}

/**
 * @brief Turn a verified Gemini draft into an analysis result.
 * @param draft Parsed Gemini JSON
 * @param callerText Original caller transcript
 * @param fallbackDocumentText Document text supplied by the user
 * @param model Model that produced the draft
 * @param latencyMs Measured latency
 */
export function analysisFromGeminiDraft(
  draft: GeminiAnalysisDraft,
  callerText: string,
  fallbackDocumentText: string,
  model: string,
  latencyMs: number,
): AnalysisResult
{
  const extracted = (draft.documentText || "").trim();
  const documentText = extracted || fallbackDocumentText;
  const quoteSource = `${documentText}\n${fallbackDocumentText}`;
  const claims: AnalysisClaim[] = [];
  let unverifiedClaimCount = 0;

  for (const [index, raw] of (draft.claims ?? []).entries())
  {
    const callerQuote = (raw.callerQuote ?? "").trim();
    const documentQuote = (raw.documentQuote ?? "").trim();
    if (!quotesAreDisplayable(callerText, quoteSource, callerQuote, documentQuote))
    {
      unverifiedClaimCount += 1;
      continue;
    }
    claims.push({
      id: `gemini-${index + 1}`,
      status: normaliseStatus(raw.status),
      callerQuote: verifiedQuote(callerText, callerQuote),
      documentQuote: verifiedQuote(quoteSource, documentQuote),
      explanation: (raw.explanation || "Gemini marked this claim.").trim(),
      box: parseBox(raw.box_2d),
      quotesVerified: true,
      source: "gemini",
    });
  }

  const warningClaim = claims.find(
    (claim) => claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected",
  );
  return {
    source: "gemini",
    model,
    decisionModel: null,
    latencyMs,
    documentText: documentText || fallbackDocumentText,
    callerIdentity: draft.callerIdentity?.trim() ?? "",
    requestedAction: draft.requestedAction?.trim() ?? "",
    claims,
    warning: warningClaim ? "Pause. Do not move money or share a code." : null,
    statusLine: warningClaim ? warningClaim.explanation : NO_WARNING_TEXT,
    verificationQuestion: hangUpAdvice(
      draft.verificationQuestion?.trim() ||
        "Hang up, then call 159 yourself, or the number already printed on your card or invoice.",
    ),
    payee: draft.payee?.trim() || extractPayee(documentText),
    amount: draft.amount?.trim() || extractAmount(documentText),
    account: draft.account?.trim() || extractAccount(documentText),
    safeClaim: false,
    fallbackReason: null,
    decisionScores: [],
    unverifiedClaimCount,
  };
}

/**
 * @brief Attach Decision 2 scores and raise a warning when a calibrated check fires.
 * @param analysis Existing analysis
 * @param scores Decision scores
 * @param decisionModel Model that produced the scores
 * @param callerText Original caller transcript
 */
export function attachDecisionScores(
  analysis: AnalysisResult,
  scores: DecisionScore[],
  decisionModel: string,
  callerText = "",
): AnalysisResult
{
  const flagged = scores.filter((score) => score.flagged && decisionFlagRaisesWarning(score.id, analysis, callerText));
  const claims = [...analysis.claims];
  for (const score of flagged)
  {
    claims.push({
      id: `decision-${score.id}`,
      status: "unsafe",
      callerQuote: "",
      documentQuote: "",
      explanation: `Decision 2 scored ${score.id.replaceAll("_", " ")} at ${score.noul.toFixed(2)}.`,
      box: null,
      quotesVerified: true,
      source: "gemini",
    });
  }
  const warning = analysis.warning ?? (flagged.length > 0 ? "Pause. Do not move money or share a code." : null);
  return {
    ...analysis,
    decisionModel,
    decisionScores: scores,
    claims,
    warning,
    statusLine: warning && !analysis.warning
      ? `Decision 2 flagged ${flagged.map((score) => score.id.replaceAll("_", " ")).join(", ")}.`
      : analysis.statusLine,
  };
}

/**
 * @brief Return true when the analysis should be treated as a warning for evaluation.
 * @param analysis Analysis result
 */
export function analysisFlagsWarning(analysis: AnalysisResult): boolean
{
  return Boolean(analysis.warning);
}

/**
 * @brief Decide whether a Decision flag should raise a warning.
 * Urgency alone does not warn unless the caller or page asks to pay, move money,
 * share a code, install remote access, or keep the call secret.
 * @param signalId Flagged Decision signal
 * @param analysis Cross-check result before Decision rows are attached
 * @param callerText Original caller transcript
 */
function decisionFlagRaisesWarning(signalId: SignalId, analysis: AnalysisResult, callerText: string): boolean
{
  if (signalId !== "urgency")
  {
    return true;
  }
  if (analysis.claims.some((claim) => claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected"))
  {
    return true;
  }
  const text = `${callerText}\n${analysis.requestedAction}\n${analysis.documentText}\n${analysis.claims.map((claim) => `${claim.callerQuote} ${claim.documentQuote}`).join("\n")}`;
  return /\b(pay|payment|transfer|safe account|new account|one[- ]time code|verification code|read me the code|pin|password|remote access|anydesk|keep (this|it) secret|don't tell|do not tell)\b/i.test(text);
}

/**
 * @brief Map a local ledger row onto an analysis claim.
 * @param entry Ledger entry
 * @param index Row index
 */
function ledgerEntryToClaim(entry: LedgerEntry, index: number): AnalysisClaim
{
  return {
    id: entry.id || `local-${index + 1}`,
    status: ledgerKindToStatus(entry.kind),
    callerQuote: entry.callerQuote,
    documentQuote: entry.documentQuote,
    explanation: entry.explanation,
    box: null,
    quotesVerified: true,
    source: "local_fallback",
  };
}

/**
 * @brief Convert a ledger kind into a claim status.
 * @param kind Ledger kind
 */
function ledgerKindToStatus(kind: LedgerKind): ClaimStatus
{
  if (kind === "conflict")
  {
    return "contradicted";
  }
  if (kind === "injection")
  {
    return "injected";
  }
  return "unsafe";
}

/**
 * @brief Coerce a model status string to the known set.
 * @param status Raw status
 */
function normaliseStatus(status: string | undefined): ClaimStatus
{
  if (
    status === "supported" ||
    status === "contradicted" ||
    status === "unsafe" ||
    status === "unknown" ||
    status === "injected"
  )
  {
    return status;
  }
  return "unknown";
}

/**
 * @brief Parse a Gemini box_2d array normalised to 0-1000.
 * @param box Raw coordinates
 */
function parseBox(box: number[] | undefined): EvidenceBox | null
{
  if (!box || box.length < 4)
  {
    return null;
  }
  const [ymin, xmin, ymax, xmax] = box;
  if ([ymin, xmin, ymax, xmax].some((value) => typeof value !== "number"))
  {
    return null;
  }
  return {
    ymin: ymin ?? 0,
    xmin: xmin ?? 0,
    ymax: ymax ?? 0,
    xmax: xmax ?? 0,
  };
}

/**
 * @brief Pull a payee line from document text when present.
 * @param documentText Document text
 */
function extractPayee(documentText: string): string
{
  const match = documentText.match(/payee:\s*(.+)/i);
  return match?.[1]?.trim() ?? "";
}

/**
 * @brief Pull an amount from document text when present.
 * @param documentText Document text
 */
function extractAmount(documentText: string): string
{
  const match = documentText.match(/£\s?\d[\d,]*(?:\.\d{2})?/);
  return match?.[0]?.trim() ?? "";
}

/**
 * @brief Pull an account number from document text when present.
 * @param documentText Document text
 */
function extractAccount(documentText: string): string
{
  const match = documentText.match(/account(?!\s+ending)\s*[:#]?\s*(\d{4,})/i);
  return match?.[1] ?? "";
}

/**
 * @brief Rewrite hang-up advice so the user hangs up first, then calls 159 themselves.
 * @param text Original next-step text
 */
function hangUpAdvice(text: string): string
{
  return text
    .replace(/hang up and call 159/gi, "hang up, then call 159 yourself")
    .replace(/I will hang up and call 159/gi, "Hang up, then call 159 yourself");
}

/**
 * @brief Parse claim objects that have already closed in a partial JSON stream.
 * @param raw Partial model output
 */
function completeClaimDrafts(raw: string): GeminiClaimDraft[]
{
  const claimsAt = raw.indexOf("\"claims\"");
  if (claimsAt < 0)
  {
    return [];
  }
  const arrayAt = raw.indexOf("[", claimsAt);
  if (arrayAt < 0)
  {
    return [];
  }
  const drafts: GeminiClaimDraft[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = arrayAt + 1; index < raw.length; index += 1)
  {
    const char = raw[index];
    if (inString)
    {
      if (escaped)
      {
        escaped = false;
      }
      else if (char === "\\")
      {
        escaped = true;
      }
      else if (char === "\"")
      {
        inString = false;
      }
      continue;
    }
    if (char === "\"")
    {
      inString = true;
      continue;
    }
    if (char === "{")
    {
      if (depth === 0)
      {
        start = index;
      }
      depth += 1;
      continue;
    }
    if (char === "}")
    {
      depth -= 1;
      if (depth === 0 && start >= 0)
      {
        const slice = raw.slice(start, index + 1);
        try
        {
          const parsed: unknown = JSON.parse(slice);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
          {
            drafts.push(parsed as GeminiClaimDraft);
          }
        }
        catch
        {
          // Incomplete or invalid claim objects are ignored until the full JSON arrives.
        }
        start = -1;
      }
      continue;
    }
    if (char === "]" && depth === 0)
    {
      break;
    }
  }
  return drafts;
}
