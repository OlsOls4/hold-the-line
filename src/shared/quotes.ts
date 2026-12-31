/**
 * @brief Collapse whitespace so a quote can be checked against source text.
 * @param text Source or quote text
 */
export function normaliseQuoteText(text: string): string
{
  return text.replace(/\s+/g, " ").trim();
}

/**
 * @brief Return true when a quote appears verbatim in the source text.
 * @param source Transcript or document text
 * @param quote Quote claimed by a model or local rule
 */
export function quoteExistsVerbatim(source: string, quote: string): boolean
{
  const needle = normaliseQuoteText(quote);
  if (!needle)
  {
    return true;
  }
  return normaliseQuoteText(source).includes(needle);
}

/**
 * @brief Keep a quote only when it exists verbatim in the source.
 * @param source Transcript or document text
 * @param quote Claimed quote
 */
export function verifiedQuote(source: string, quote: string): string
{
  return quoteExistsVerbatim(source, quote) ? quote.trim() : "";
}

/**
 * @brief Return true when at least one claimed quote is present and every claimed quote is verbatim.
 * @param callerText Caller transcript
 * @param documentText Document or screen text
 * @param callerQuote Claimed caller quote
 * @param documentQuote Claimed document quote
 */
export function quotesAreDisplayable(
  callerText: string,
  documentText: string,
  callerQuote: string,
  documentQuote: string,
): boolean
{
  const callerOk = quoteExistsVerbatim(callerText, callerQuote);
  const documentOk = quoteExistsVerbatim(documentText, documentQuote);
  const hasQuote = Boolean(normaliseQuoteText(callerQuote) || normaliseQuoteText(documentQuote));
  return callerOk && documentOk && hasQuote;
}
