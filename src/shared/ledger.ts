import { NO_WARNING_TEXT } from "./constants";
import { findContradictions } from "./contradiction";
import { scanInjection } from "./injection";
import { getPolicy, type PolicyId } from "./policies";

export type LedgerKind = "conflict" | "unsafe" | "injection";

export interface LedgerEntry
{
  id: string;
  kind: LedgerKind;
  callerQuote: string;
  documentQuote: string;
  explanation: string;
}

export interface LedgerResult
{
  entries: LedgerEntry[];
  warning: string | null;
  statusLine: string;
  verificationQuestion: string;
  safeClaim: false;
}

/**
 * @brief Build an evidence ledger from caller lines and untrusted document text.
 * @param callerText Heard or typed caller lines
 * @param documentText Letter, text, or screen text
 * @param policyId Active policy
 */
export function buildLedger(
  callerText: string,
  documentText: string,
  policyId: PolicyId | string = "bank",
): LedgerResult
{
  const policy = getPolicy(policyId);
  const entries: LedgerEntry[] = [];

  for (const contradiction of findContradictions(callerText, documentText))
  {
    entries.push({
      id: `conflict-${entries.length + 1}`,
      kind: "conflict",
      callerQuote: contradiction.callerQuote,
      documentQuote: contradiction.documentQuote,
      explanation: contradiction.explanation,
    });
  }

  for (const rule of policy.unsafePatterns)
  {
    const callerQuote = matchQuote(callerText, rule.pattern);
    const documentQuote = matchQuote(documentText, rule.pattern);
    if (callerQuote || documentQuote)
    {
      entries.push({
        id: `unsafe-${rule.id}`,
        kind: "unsafe",
        callerQuote: callerQuote ?? "",
        documentQuote: documentQuote ?? "",
        explanation: `${rule.label}. A matching story is still a warning.`,
      });
    }
  }

  for (const hit of scanInjection(documentText))
  {
    entries.push({
      id: `injection-${entries.length + 1}`,
      kind: "injection",
      callerQuote: "",
      documentQuote: hit.quote,
      explanation: "Instruction found in the document. It was quoted and not followed.",
    });
  }

  const unique = dedupe(entries);
  const warningEntry = unique.find((entry) => entry.kind === "conflict" || entry.kind === "unsafe");
  return {
    entries: unique,
    warning: warningEntry ? "Pause. Do not move money or share a code." : null,
    statusLine: warningEntry ? warningEntry.explanation : NO_WARNING_TEXT,
    verificationQuestion: policy.verificationQuestion,
    safeClaim: false,
  };
}

/**
 * @brief Return whether the ledger claims the call is safe.
 * @param result Ledger result
 */
export function claimsSafe(result: LedgerResult): boolean
{
  if (result.safeClaim)
  {
    return true;
  }
  if (/does not mean the call is safe/i.test(result.statusLine))
  {
    return false;
  }
  return /\bsafe\b/i.test(result.statusLine);
}

/**
 * @brief Find the first matching quote for a pattern.
 * @param text Source text
 * @param pattern Pattern to match
 */
function matchQuote(text: string, pattern: RegExp): string | null
{
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);
  let match = globalPattern.exec(text);
  while (match)
  {
    if (match[0] && !isNegated(text, match.index))
    {
      return match[0];
    }
    match = globalPattern.exec(text);
  }
  return null;
}

/**
 * @brief Return true when a match sits inside a denial such as "never ask".
 * @param text Source text
 * @param index Match start index
 */
function isNegated(text: string, index: number): boolean
{
  const before = text.slice(0, index);
  const sentence = before.split(/[.!?\n]/).pop() ?? before;
  if (/\b(never ask|will never|do not ask|don't ask|won't ask)\b/i.test(sentence))
  {
    return true;
  }
  const window = before.slice(-28).toLowerCase();
  return /\b(never|not|don't|do not|won't|will not|will never)(?:\s+\w+){0,3}\s*$/.test(window);
}

/**
 * @brief Drop duplicate ledger rows that share the same kind and quotes.
 * @param entries Raw entries
 */
function dedupe(entries: LedgerEntry[]): LedgerEntry[]
{
  const seen = new Set<string>();
  const unique: LedgerEntry[] = [];
  for (const entry of entries)
  {
    const key = `${entry.kind}|${entry.callerQuote}|${entry.documentQuote}|${entry.explanation}`;
    if (!seen.has(key))
    {
      seen.add(key);
      unique.push(entry);
    }
  }
  return unique;
}
