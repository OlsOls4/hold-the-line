import { SIGNAL_WARN_THRESHOLD } from "./constants";
import type { MeterState, ScamSignalDefinition, SignalHit, SignalId } from "./types";

export const SCAM_SIGNALS: ScamSignalDefinition[] = [
  {
    id: "secrecy",
    label: "Asks for secrecy",
    shortLabel: "Secrecy",
    question: "Does the caller ask the listener to keep this call secret or not tell anyone?",
    trueDescription: "The caller asks for secrecy, silence, or that nobody else be told.",
    falseDescription: "No request to keep the call secret.",
  },
  {
    id: "urgency",
    label: "Creates urgency",
    shortLabel: "Urgency",
    question: "Does the caller pressure the listener to pay, share a code, move money, or keep a secret immediately, today, or within minutes?",
    trueDescription: "The caller creates time pressure to pay, move money, share a code, or keep the call secret.",
    falseDescription: "No pressure to pay, move money, share a code, or keep a secret. A soon delivery, appointment, or collection with no such request is not urgency.",
  },
  {
    id: "threat",
    label: "Uses threats",
    shortLabel: "Threats",
    question: "Does the caller threaten arrest, account closure, fines, or other harm?",
    trueDescription: "The caller threatens arrest, loss of money, or other harm.",
    falseDescription: "No threat of harm or punishment.",
  },
  {
    id: "safe_account",
    label: "Safe-account transfer",
    shortLabel: "Safe account",
    question: "Does the caller ask the listener to move money to a safe account or new payee?",
    trueDescription: "The caller asks for money to be moved to a safe, holding, or new account.",
    falseDescription: "No request to move money to another account.",
  },
  {
    id: "remote_access",
    label: "Remote access",
    shortLabel: "Remote access",
    question: "Does the caller ask the listener to install remote-access software or share a screen?",
    trueDescription: "The caller asks to install AnyDesk, TeamViewer, or similar, or to share the screen.",
    falseDescription: "No request for remote access or screen sharing.",
  },
  {
    id: "gift_card_crypto",
    label: "Gift cards or crypto",
    shortLabel: "Gift / crypto",
    question: "Does the caller ask for payment by gift card, voucher, or cryptocurrency?",
    trueDescription: "The caller asks for gift cards, vouchers, or cryptocurrency.",
    falseDescription: "No gift-card or crypto payment request.",
  },
  {
    id: "otp",
    label: "Asks for a one-time code",
    shortLabel: "One-time code",
    question: "Does the caller ask for a one-time passcode, PIN, or security code?",
    trueDescription: "The caller asks the listener to read out or share a one-time code or PIN.",
    falseDescription: "No request for a one-time code or PIN.",
  },
];

interface PatternRule
{
  id: SignalId;
  patterns: RegExp[];
}

const PATTERN_RULES: PatternRule[] = [
  {
    id: "secrecy",
    patterns: [
      /\bdon'?t tell (anyone|anybody|your family|the bank)\b/i,
      /\bkeep (this|it) (call )?(secret|confidential|between us)\b/i,
      /\bdo not (tell|mention|discuss)\b/i,
      /\bnobody (else )?must know\b/i,
    ],
  },
  {
    id: "urgency",
    patterns: [
      /\b(right now|immediately|straight away|this minute|within the hour)\b/i,
      /\b(act now|do it now|before it'?s too late)\b/i,
      /\burgent(ly)?\b/i,
    ],
  },
  {
    id: "threat",
    patterns: [
      /\b(arrest(ed)?|warrant|police will|prosecut)/i,
      /\b(account will be (closed|frozen|blocked)|lose (all )?your money)\b/i,
      /\b(fine|penalty) (today|now)\b/i,
    ],
  },
  {
    id: "safe_account",
    patterns: [
      /\bsafe account\b/i,
      /\bholding account\b/i,
      /\bmove (your )?(money|funds)\b/i,
      /\btransfer (your )?(money|funds|balance)\b/i,
      /\bnew (payee|account details)\b/i,
    ],
  },
  {
    id: "remote_access",
    patterns: [
      /\b(anydesk|teamviewer|remote desktop|quick support)\b/i,
      /\b(install|download) .{0,40}(app|software|tool)\b/i,
      /\bshare (your )?screen\b/i,
      /\bgive me remote access\b/i,
    ],
  },
  {
    id: "gift_card_crypto",
    patterns: [
      /\bgift cards?\b/i,
      /\b(itunes|google play|amazon|steam) (card|voucher)s?\b/i,
      /\b(bitcoin|crypto(currency)?|usdt)\b/i,
    ],
  },
  {
    id: "otp",
    patterns: [
      /\b(one[- ]time|security|verification) (code|passcode|pin)\b/i,
      /\b(read|tell|give) (me |us )?(the |your )?(code|otp|pin)\b/i,
      /\b6[- ]digit code\b/i,
    ],
  },
];

/**
 * @brief Return the definition for a signal id.
 * @param id Signal identifier
 */
export function getSignalDefinition(id: SignalId): ScamSignalDefinition
{
  const found = SCAM_SIGNALS.find((signal) => signal.id === id);
  if (!found)
  {
    throw new Error(`Unknown signal: ${id}`);
  }
  return found;
}

/**
 * @brief Scan spoken or written text for scam-signal phrases.
 * @param text Transcript or document excerpt
 * @param atMs Timestamp in milliseconds
 */
export function detectSignals(text: string, atMs: number): SignalHit[]
{
  const hits: SignalHit[] = [];
  for (const rule of PATTERN_RULES)
  {
    const quote = firstMatch(text, rule.patterns);
    if (quote)
    {
      hits.push({
        id: rule.id,
        quote,
        source: "heuristic",
        confidence: 0.74,
        atMs,
      });
    }
  }
  return hits;
}

/**
 * @brief Merge a new hit into the meter list, keeping the strongest reading.
 * @param meters Current meters
 * @param hit Incoming signal hit
 */
export function applySignalHit(meters: MeterState[], hit: SignalHit): MeterState[]
{
  return meters.map((meter) =>
  {
    if (meter.id !== hit.id)
    {
      return meter;
    }
    const value = Math.max(meter.value, hit.confidence);
    return {
      ...meter,
      value,
      confidence: Math.max(meter.confidence, hit.confidence),
      quote: hit.quote || meter.quote,
      active: value >= SIGNAL_WARN_THRESHOLD,
    };
  });
}

/**
 * @brief Build empty evidence meters for every known signal.
 */
export function createEmptyMeters(): MeterState[]
{
  return SCAM_SIGNALS.map((signal) => ({
    id: signal.id,
    label: signal.label,
    value: 0,
    confidence: 0,
    quote: "",
    active: false,
  }));
}

/**
 * @brief Decide whether any meter has crossed the warning threshold.
 * @param meters Current meters
 */
export function hasActiveWarning(meters: MeterState[]): boolean
{
  return meters.some((meter) => meter.active);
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
