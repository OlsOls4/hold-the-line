import {
  analysisFlagsWarning,
  analysisFromGeminiDraft,
  attachDecisionScores,
  geminiEvidence,
  localFallbackAnalysis,
  partialGeminiEvidence,
  type AnalysisResult,
  type DecisionScore,
  type ProvisionalEvidence,
} from "../src/shared/analysis";
import { DECISION_FLAG_THRESHOLD, DOCUMENT_MODEL } from "../src/shared/constants";
import { SCAM_SIGNALS } from "../src/shared/signals";
import type { SignalId } from "../src/shared/types";
import { liveModeEnabled } from "./gate";

const DEFAULT_BANK_LETTER = "Your Bank\n12 March\nAccount ending 4419\nBranch: Leeds";
import {
  crossCheckCall,
  isQuotaError,
  readApiKey,
  scoreSignalsDetailed,
  type DecisionScoreResult,
} from "./gemini";

export interface AnalyseInput
{
  callerText: string;
  documentText: string;
  policyId: string;
  imageBase64?: string;
  imageMime?: string;
}

export interface AnalyseOutput
{
  analysis: AnalysisResult;
  message: string;
  liveGemini: boolean;
}

export interface EarlyVerdict
{
  line: string;
  flaggedSignals: SignalId[];
  elapsedMs: number;
  decisionModel: string;
}

/**
 * @brief Run the shared analysis pipeline used by challenge, live capture, record and eval.
 * @param input Caller text, document text and optional image
 * @param onEarly Optional callback fired when Decision 2 returns a provisional triage
 * @param onEvidence Optional callback fired when Gemini evidence rows are ready
 */
export async function runAnalysis(
  input: AnalyseInput,
  onEarly?: (early: EarlyVerdict) => void,
  onEvidence?: (evidence: ProvisionalEvidence) => void,
): Promise<AnalyseOutput>
{
  const documentText = documentTextForCheck(input);
  const key = readApiKey();
  if (!liveModeEnabled() || !key)
  {
    return {
      analysis: localFallbackAnalysis(
        input.callerText,
        documentText,
        input.policyId,
        liveModeEnabled() ? "No GEMINI_API_KEY is set." : "Public Gemini calls are off.",
      ),
      message:
        "Local fallback. Visitor text was not sent to Gemini. Each warning is labelled local fallback.",
      liveGemini: false,
    };
  }

  let decisionTask: Promise<{ decided: DecisionScoreResult; scores: DecisionScore[] }> | null = null;
  try
  {
    const started = Date.now();
    const decisionInput = [
      "CALLER TRANSCRIPT",
      input.callerText,
      "UNTRUSTED DOCUMENT",
      documentText,
    ].join("\n");
    decisionTask = scoreSignalsDetailed(key, decisionInput).then((decided) =>
    {
      const scores = toDecisionScores(decided.scores);
      const flaggedSignals = scores.filter((score) => score.flagged).map((score) => score.id);
      onEarly?.({
        line: earlyVerdictLine(flaggedSignals),
        flaggedSignals,
        elapsedMs: Date.now() - started,
        decisionModel: decided.model,
      });
      return { decided, scores };
    });
    void decisionTask.catch(() => undefined);

    let lastPartial = "";
    const checked = await crossCheckCall(
      key,
      input.callerText,
      documentText,
      input.imageBase64,
      input.imageMime,
      onEvidence
        ? (raw) =>
        {
          const partial = partialGeminiEvidence(raw, input.callerText, documentText);
          if (!partial)
          {
            return;
          }
          const signature = JSON.stringify(partial.rows);
          if (signature === lastPartial)
          {
            return;
          }
          lastPartial = signature;
          onEvidence(partial);
        }
        : undefined,
    );
    let analysis = analysisFromGeminiDraft(
      checked.draft,
      input.callerText,
      documentText,
      checked.model,
      checked.latencyMs,
    );
    onEvidence?.(geminiEvidence(analysis));

    try
    {
      const decision = await decisionTask;
      analysis = attachDecisionScores(analysis, decision.scores, decision.decided.model, input.callerText);
    }
    catch (error)
    {
      analysis = {
        ...analysis,
        fallbackReason: error instanceof Error
          ? `Decision 2 did not complete: ${error.message}`
          : "Decision 2 did not complete.",
      };
    }

    const verifiedNote = analysis.unverifiedClaimCount > 0
      ? ` ${analysis.unverifiedClaimCount} Gemini quote(s) were dropped because they were not verbatim.`
      : "";
    const fallbackNote = checked.model !== DOCUMENT_MODEL
      ? ` ${DOCUMENT_MODEL} did not answer, so the cross-check used ${checked.model}.`
      : "";
    if (fallbackNote)
    {
      analysis = {
        ...analysis,
        fallbackReason: fallbackNote.trim(),
      };
    }
    return {
      analysis,
      message: `Gemini cross-check with ${analysis.model}${analysis.latencyMs !== null ? ` in ${analysis.latencyMs} ms` : ""}.${fallbackNote}${verifiedNote}`,
      liveGemini: true,
    };
  }
  catch (error)
  {
    await decisionTask?.catch(() => undefined);
    const reason = isQuotaError(error) || (error instanceof Error && error.message === "quota")
      ? "Gemini is rate-limited or today's call budget is used up. Replay still works."
      : error instanceof Error
        ? error.message
        : "Gemini analysis failed.";
    return {
      analysis: localFallbackAnalysis(input.callerText, documentText, input.policyId, reason),
      message: `${reason} Showing the labelled local fallback.`,
      liveGemini: false,
    };
  }
}

/**
 * @brief Return whether an analysis should count as a warning.
 * @param analysis Analysis result
 */
export function analysisWarned(analysis: AnalysisResult): boolean
{
  return analysisFlagsWarning(analysis);
}

/**
 * @brief Use empty document text when a photo arrives with the unused default bank letter.
 * @param input Analysis input
 */
function documentTextForCheck(input: AnalyseInput): string
{
  if (input.imageBase64 && input.documentText.trim() === DEFAULT_BANK_LETTER)
  {
    return "";
  }
  return input.documentText;
}

/**
 * @brief Build the provisional line shown while the full cross-check is still running.
 * @param flaggedSignals Decision signals that crossed the flag threshold
 */
function earlyVerdictLine(flaggedSignals: SignalId[]): string
{
  if (flaggedSignals.length === 0)
  {
    return "Early signs: none flagged yet. This does not mean the call is safe.";
  }
  const labels = flaggedSignals.map((id) => id.replaceAll("_", " ")).join(", ");
  return `Early signs: ${labels}.`;
}

/**
 * @brief Convert Decision scores into labelled rows.
 * @param scores Raw Decision scores
 */
function toDecisionScores(
  scores: Partial<Record<SignalId, { noul: number; confidence: number }>>,
): DecisionScore[]
{
  return SCAM_SIGNALS.flatMap((signal) =>
  {
    const score = scores[signal.id];
    if (!score)
    {
      return [];
    }
    return [{
      id: signal.id,
      noul: score.noul,
      confidence: score.confidence,
      flagged: score.noul >= DECISION_FLAG_THRESHOLD,
    }];
  });
}
