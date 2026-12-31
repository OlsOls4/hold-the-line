/**
 * @brief Redact account numbers, sort codes and one-time codes from shareable text.
 * @param text Raw summary text
 */
export function redactSensitiveText(text: string): string
{
  return text
    .replace(/\b\d{2}-\d{2}-\d{2}\b/g, "[sort code redacted]")
    .replace(/\b\d{6,}\b/g, "[number redacted]")
    .replace(/\b(?:code|otp|pin)\s*[:\-]?\s*\d{4,8}\b/gi, "[code redacted]");
}

/**
 * @brief Build a short redacted summary a user can copy to someone they trust.
 * @param input Analysis fields used in the summary
 */
export function buildShareSummary(input: {
  callerIdentity: string;
  requestedAction: string;
  statusLine: string;
  claims: Array<{ callerQuote: string; documentQuote: string; explanation: string }>;
}): string
{
  const lines = [
    "Hold the Line summary",
    input.callerIdentity ? `Caller said they were: ${input.callerIdentity}` : "Caller identity was not confirmed.",
    input.requestedAction ? `They asked me to: ${input.requestedAction}` : "No requested action was extracted.",
    input.statusLine,
    ...input.claims.slice(0, 4).map((claim) =>
    {
      const caller = claim.callerQuote ? `Caller: ${claim.callerQuote}` : "Caller: —";
      const documentQuote = claim.documentQuote ? `Document: ${claim.documentQuote}` : "Document: —";
      return `${claim.explanation} ${caller} / ${documentQuote}`;
    }),
    "This is not a statement that the call is safe. If worried, hang up, then call 159 yourself, or Report Fraud.",
  ];
  return redactSensitiveText(lines.join("\n"));
}
