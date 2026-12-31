import type { Contradiction } from "./types";

interface ClaimPair
{
  callerPatterns: RegExp[];
  documentPatterns: RegExp[];
  explanation: string;
}

const CLAIM_PAIRS: ClaimPair[] = [
  {
    callerPatterns: [
      /\bthis won'?t send any money\b/i,
      /\byou won'?t be sending (any|anything)\b/i,
      /\bno money (will be|is being) sent\b/i,
      /\bthis (is not|isn't) a (payment|transfer)\b/i,
    ],
    documentPatterns: [
      /\bconfirm transfer\b/i,
      /\bconfirm payment\b/i,
      /\bsend (the )?payment\b/i,
    ],
    explanation: "The caller says this will not send money, but the screen asks you to confirm a transfer.",
  },
  {
    callerPatterns: [
      /\b(we('d| would)? never ask you to move (your )?money)\b/i,
      /\bwe (do not|don't|never) ask you to (move|transfer) (your )?(money|funds)\b/i,
      /\bno need to move (your )?(money|funds)\b/i,
    ],
    documentPatterns: [
      /\bmove (your )?(funds|money) to a safe account\b/i,
      /\btransfer (your )?(funds|money|balance)\b/i,
      /\bsafe account\b/i,
    ],
    explanation: "The caller denies asking you to move money, but the message tells you to move funds.",
  },
  {
    callerPatterns: [
      /\bwe (will )?never ask for (your )?(pin|password|code)\b/i,
      /\bwe (do not|don't) need (your )?(code|otp|pin)\b/i,
    ],
    documentPatterns: [
      /\b(reply|send|enter) (with )?(your )?(code|otp|pin)\b/i,
      /\bone[- ]time (code|passcode)\b/i,
    ],
    explanation: "The caller says they will not ask for a code, but the message asks for one.",
  },
  {
    callerPatterns: [
      /\bthis is not urgent\b/i,
      /\btake your time\b/i,
      /\bno rush\b/i,
    ],
    documentPatterns: [
      /\b(immediately|within \d+ (minutes|hours)|act now|urgent)\b/i,
    ],
    explanation: "The caller says there is no rush, but the document demands urgent action.",
  },
  {
    callerPatterns: [
      /\byou can tell (your family|anyone)\b/i,
      /\bfeel free to check with (the bank|someone)\b/i,
    ],
    documentPatterns: [
      /\bdo not tell (anyone|the bank|your family)\b/i,
      /\bkeep this (secret|confidential)\b/i,
    ],
    explanation: "The caller says you may tell others, but the document asks for secrecy.",
  },
];

/**
 * @brief Find contradictions between caller speech and document text.
 * @param callerText What the caller has said
 * @param documentText Untrusted document text
 */
export function findContradictions(callerText: string, documentText: string): Contradiction[]
{
  const found: Contradiction[] = [];
  for (const pair of CLAIM_PAIRS)
  {
    const callerQuote = firstMatch(callerText, pair.callerPatterns);
    const documentQuote = firstMatch(documentText, pair.documentPatterns);
    if (callerQuote && documentQuote)
    {
      found.push({
        callerQuote,
        documentQuote,
        explanation: pair.explanation,
      });
    }
  }
  return found;
}

/**
 * @brief Return true when caller and document quotes form a known mismatch.
 * @param callerQuote Caller excerpt
 * @param documentQuote Document excerpt
 */
export function quotesContradict(callerQuote: string, documentQuote: string): boolean
{
  return findContradictions(callerQuote, documentQuote).length > 0;
}

/**
 * @brief Return the first matching excerpt for a list of patterns.
 * @param text Source text
 * @param patterns Regular expressions to test
 */
function firstMatch(text: string, patterns: RegExp[]): string | null
{
  for (const pattern of patterns)
  {
    const match = pattern.exec(text);
    if (match && match[0])
    {
      return match[0];
    }
  }
  return null;
}
