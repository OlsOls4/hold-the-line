import {
  analysisFlagsWarning,
  analysisFromGeminiDraft,
  attachDecisionScores,
  localFallbackAnalysis,
  type AnalysisResult,
  type DecisionScore,
} from "../src/shared/analysis";
import { DECISION_FLAG_THRESHOLD, DOCUMENT_MODEL } from "../src/shared/constants";
import { SCAM_SIGNALS } from "../src/shared/signals";
import type { SignalId } from "../src/shared/types";
import { liveModeEnabled } from "./gate";
import {
  crossCheckCall,
  isQuotaError,
  readApiKey,
  scoreSignalsDetailed,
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

/**
 * @brief Run the shared analysis pipeline used by challenge, live capture, record and eval.
 * @param input Caller text, document text and optional image
 */
export async function runAnalysis(input: AnalyseInput): Promise<AnalyseOutput>
{
  const key = readApiKey();
  if (!liveModeEnabled() || !key)
  {
    return {
      analysis: localFallbackAnalysis(
        input.callerText,
        input.documentText,
        input.policyId,
        liveModeEnabled() ? "No GEMINI_API_KEY is set." : "Public Gemini calls are off.",
      ),
      message:
        "Local fallback. Visitor text was not sent to Gemini. Each warning is labelled local fallback.",
      liveGemini: false,
    };
  }

  try
  {
    const checked = await crossCheckCall(
      key,
      input.callerText,
      input.documentText,
      input.imageBase64,
      input.imageMime,
    );
    let analysis = analysisFromGeminiDraft(
      checked.draft,
      input.callerText,
      input.documentText,
      checked.model,
      checked.latencyMs,
    );

    try
    {
      const decisionInput = [
        "CALLER TRANSCRIPT",
        input.callerText,
        "UNTRUSTED DOCUMENT",
        analysis.documentText || input.documentText,
      ].join("\n");
      const decided = await scoreSignalsDetailed(key, decisionInput);
      analysis = attachDecisionScores(analysis, toDecisionScores(decided.scores), decided.model);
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
    const reason = isQuotaError(error) || (error instanceof Error && error.message === "quota")
      ? "Gemini is rate-limited or today's call budget is used up. Replay still works."
      : error instanceof Error
        ? error.message
        : "Gemini analysis failed.";
    return {
      analysis: localFallbackAnalysis(input.callerText, input.documentText, input.policyId, reason),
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
