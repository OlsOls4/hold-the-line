import type { AnalysisClaim, AnalysisResult } from "./analysis";

const GREETING_ONLY =
  /^(hello|hi|hey|good morning|good afternoon|good evening)\b/i;
const SELF_INTRODUCTION = /^(this is|i am|i'm|my name is)\b/i;
const FRAUD_TEAM_INTRO = /\b(this is|i am|i'm)\b.{0,40}\b(fraud team|your bank)\b/i;
const ACTION_WORDS =
  /\b(secure account|safe account|don't tell|do not tell|move (it|your|the)|transfer|tap|confirm|pin|code)\b/i;
const BARE_HEADER =
  /^(your bank|branch\s*:|account ending|\d{1,2}\s+\w+|banking)$/i;
const SECRECY_CLAIM = /secret|don't tell|do not tell|accounts team|anyone at the branch/i;
const UNKNOWN_AMOUNT = /unknown|not stated|not specified|unspecified|n\/a|\bnone\b|not given/i;
const GENERIC_DESTINATION = /^(the |a |an )?(safe|secure|holding|new) account$/i;

/**
 * @brief True when a caller quote is only a greeting or self-introduction.
 * @param quote Caller quote
 */
export function isGreetingOrIntroduction(quote: string): boolean
{
  const text = quote.trim();
  if (!text)
  {
    return false;
  }
  if (ACTION_WORDS.test(text))
  {
    return false;
  }
  return GREETING_ONLY.test(text) || SELF_INTRODUCTION.test(text) || FRAUD_TEAM_INTRO.test(text);
}

/**
 * @brief True when a claim is a mismatch, warning or ignored injection.
 * @param claim Analysis claim
 */
export function isWarningClaim(claim: AnalysisClaim): boolean
{
  return claim.status === "contradicted" || claim.status === "unsafe" || claim.status === "injected";
}

/**
 * @brief Choose the claim that should drive the verdict box and the quote beside it.
 * @param claims Analysis claims
 */
export function pickHighlightClaim(claims: AnalysisClaim[]): AnalysisClaim | null
{
  const warning = claims.filter(isWarningClaim);
  const usable = warning.filter((claim) => !isGreetingOrIntroduction(claim.callerQuote));
  const pool = usable.length > 0 ? usable : warning;
  if (pool.length === 0)
  {
    return claims.find((claim) => claim.box || claim.callerQuote) ?? null;
  }
  return [...pool].sort((left, right) => highlightScore(right) - highlightScore(left))[0] ?? null;
}

/**
 * @brief True when a document quote actually supports the claim beside it.
 * @param claim Analysis claim
 */
export function documentQuoteIsRelevant(claim: AnalysisClaim): boolean
{
  const documentQuote = claim.documentQuote.trim();
  if (!documentQuote)
  {
    return false;
  }
  if (BARE_HEADER.test(documentQuote))
  {
    return false;
  }
  if (SECRECY_CLAIM.test(`${claim.callerQuote} ${claim.explanation}`) && /^branch\s*:/i.test(documentQuote))
  {
    return false;
  }
  const docTokens = contentTokens(documentQuote);
  const claimTokens = contentTokens(`${claim.callerQuote} ${claim.explanation}`);
  if (docTokens.some((token) => claimTokens.includes(token)))
  {
    return true;
  }
  if (SECRECY_CLAIM.test(`${claim.callerQuote} ${claim.explanation}`))
  {
    return /tell|secret|card|pin|never ask|call the number/i.test(documentQuote);
  }
  return documentQuote.length >= 8;
}

/**
 * @brief Show an unknown amount in plain words.
 * @param amount Amount from the check
 */
export function displayAmount(amount: string): string
{
  if (!amount.trim() || UNKNOWN_AMOUNT.test(amount))
  {
    return "Amount not stated";
  }
  return amount;
}

/**
 * @brief Show an unknown payee in plain words.
 * @param payee Payee from the check
 */
export function displayPayee(payee: string): string
{
  const text = payee.split(" (")[0]?.trim() ?? "";
  if (!text || /^(unknown|not named|not stated|not specified|n\/a|none|unspecified|not given)\b/i.test(text))
  {
    return "Payee not stated";
  }
  return text;
}

/**
 * @brief Keep a payee only when that name appears on the document or screen.
 * A name taken only from the caller's words is not shown as the destination.
 * A phrase such as "safe account" is not a named payee, even when the page uses those words.
 * @param payee Payee returned by the check
 * @param documentText What the page says
 */
export function documentPayee(payee: string, documentText: string): string
{
  const shown = displayPayee(payee);
  if (shown === "Payee not stated" || GENERIC_DESTINATION.test(shown))
  {
    return "";
  }
  if (!documentText.toLowerCase().includes(shown.toLowerCase()))
  {
    return "";
  }
  return shown;
}

/**
 * @brief Keep a destination account only when the document or screen states that account number.
 * An "account ending" number is the visitor's own account. A phrase such as "safe account" is not an account number.
 * @param account Account returned by the check
 * @param documentText What the page says
 */
export function destinationAccount(account: string, documentText: string): string
{
  const digits = (account.match(/\d{4,}/) ?? [])[0] ?? "";
  if (!digits || !documentText.includes(digits))
  {
    return "";
  }
  const endingOnly = new RegExp(`account\\s+ending\\s+${digits}`, "i");
  const destinationMention = new RegExp(
    `(?:payee|sort code|account on file|new account|account\\s*[:#]|transfer(?:\\s+to)?|pay(?:\\s+to)?)[^\\n]{0,48}${digits}`,
    "i",
  );
  if (endingOnly.test(documentText) && !destinationMention.test(documentText))
  {
    return "";
  }
  return digits;
}

/**
 * @brief Show the short account text without a doubled label.
 * @param account Account from the check
 */
export function displayAccount(account: string): string
{
  const short = account.split(" (")[0]?.trim() ?? "";
  if (!short)
  {
    return "";
  }
  const withoutLabel = short.replace(/^account\s*:?\s*/i, "").trim();
  return withoutLabel ? `Account: ${withoutLabel}` : "";
}

/**
 * @brief Build the mock money-flow sentence.
 * @param amount Displayed amount
 * @param payee Displayed payee
 */
export function mockMoneyFlowLine(amount: string, payee: string): string
{
  const cleanPayee = payee.replace(/\.+$/, "");
  if (amount === "Amount not stated" && cleanPayee === "Payee not stated")
  {
    return "Mock money flow: the amount and payee are not stated on the page.";
  }
  if (amount === "Amount not stated")
  {
    return `Mock money flow: the amount is not stated on the page. The payee shown is ${cleanPayee}.`;
  }
  return `Mock money flow: ${amount} would go to ${cleanPayee}.`;
}

/**
 * @brief True when two caller quotes are the same spoken line.
 * @param left First quote
 * @param right Second quote
 */
export function sameCallerQuote(left: string, right: string): boolean
{
  return normaliseQuote(left) === normaliseQuote(right) && normaliseQuote(left).length > 0;
}

/**
 * @brief Choose the last-look heading for this page.
 * @param policyId Active policy
 * @param documentText Page text
 */
export function lastLookHeading(policyId: string, documentText: string): string
{
  if (policyId === "supplier")
  {
    return "If you paid this invoice";
  }
  if (!/\bconfirm\b|\btransfer\b/i.test(documentText))
  {
    return "If you did what they asked";
  }
  return "If you tapped Confirm";
}

/**
 * @brief Strip trailing sentence punctuation before a share note joins clauses.
 * @param text Clause text
 */
export function stripSharePunctuation(text: string): string
{
  return text.trim().replace(/[.!?]+$/g, "");
}

/**
 * @brief Build a short note without model names or scores.
 * @param analysis Analysis result
 * @param callerFallback Caller text if no claim quote exists
 * @param documentFallback Document text if no claim quote exists
 */
export function plainShareNote(
  analysis: AnalysisResult | null,
  callerFallback: string,
  documentFallback: string,
): string
{
  const claim = analysis?.claims.find((item) => item.callerQuote || item.documentQuote);
  const said = stripSharePunctuation(claim?.callerQuote || callerFallback || "something that worried me");
  const page = stripSharePunctuation(
    claim?.documentQuote || documentFallback.split("\n")[0] || "the page in front of me",
  );
  const flagged = stripSharePunctuation(
    analysis ? (analysis.statusLine.trim() || "the story did not hold up") : "the story did not hold up",
  );
  return `I got a call. They said: “${said}”. The page says: “${page}”. Hold the Line flagged: ${flagged}. I'm going to hang up and call 159.`;
}

/**
 * @brief True when a mismatch explanation repeats the status line.
 * @param explanation Row explanation
 * @param statusLine Verdict status line
 */
export function explanationRepeatsStatus(explanation: string, statusLine: string): boolean
{
  return normaliseSentence(explanation) === normaliseSentence(statusLine);
}

/**
 * @brief Score a claim for the verdict highlight.
 * @param claim Analysis claim
 */
function highlightScore(claim: AnalysisClaim): number
{
  let score = 0;
  if (claim.status === "contradicted")
  {
    score += 30;
  }
  else if (claim.status === "injected")
  {
    score += 26;
  }
  else if (claim.status === "unsafe")
  {
    score += 22;
  }
  if (claim.callerQuote && claim.documentQuote && claim.box)
  {
    score += 8;
  }
  else if (claim.callerQuote && claim.documentQuote)
  {
    score += 5;
  }
  else if (claim.box)
  {
    score += 3;
  }
  if (claim.callerQuote)
  {
    score += 2;
  }
  return score;
}

/**
 * @brief Split text into comparable content words.
 * @param text Source text
 */
function contentTokens(text: string): string[]
{
  return text
    .toLowerCase()
    .replace(/[^a-z0-9£]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));
}

/**
 * @brief Normalise a sentence for duplicate checks.
 * @param text Sentence
 */
function normaliseSentence(text: string): string
{
  return text.trim().toLowerCase().replace(/[.!?]+$/g, "");
}

/**
 * @brief Normalise a quote for duplicate checks.
 * @param text Quote text
 */
function normaliseQuote(text: string): string
{
  return text
    .trim()
    .replace(/^[“"']+|[”"']+$/g, "")
    .replace(/[.!?]+$/g, "")
    .toLowerCase();
}

const STOP_WORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "your",
  "says",
  "said",
  "page",
  "caller",
  "screen",
  "letter",
]);
