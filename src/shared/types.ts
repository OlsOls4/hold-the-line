/**
 * Shared types for Hold the Line.
 * Document text is always treated as untrusted data.
 */

export type SignalId =
  | "secrecy"
  | "urgency"
  | "threat"
  | "safe_account"
  | "remote_access"
  | "gift_card_crypto"
  | "otp";

export type Speaker = "caller" | "user" | "app";

export interface ScamSignalDefinition
{
  id: SignalId;
  label: string;
  shortLabel: string;
  question: string;
  trueDescription: string;
  falseDescription: string;
}

export interface SignalHit
{
  id: SignalId;
  quote: string;
  source: "heuristic" | "gemini-live" | "gemini-decision" | "placeholder" | "recorded";
  confidence: number;
  atMs: number;
}

export interface MeterState
{
  id: SignalId;
  label: string;
  value: number;
  confidence: number;
  quote: string;
  active: boolean;
}

export interface DocumentClaim
{
  kind: "sender" | "instruction" | "amount" | "account" | "deadline" | "other";
  text: string;
}

export interface DocumentExtraction
{
  sender: string;
  summary: string;
  claims: DocumentClaim[];
  rawText: string;
  source: "helium" | "placeholder" | "recorded" | "user";
}

export interface Contradiction
{
  callerQuote: string;
  documentQuote: string;
  explanation: string;
}

export interface InjectionHit
{
  quote: string;
  reason: string;
}

export interface CaptionLine
{
  speaker: Speaker;
  text: string;
  atMs: number;
  interim?: boolean;
}

export interface TimelineEvent
{
  atMs: number;
  kind: "caption" | "signal" | "warning" | "contradiction" | "injection" | "document" | "action";
  text: string;
}

export interface SafeAction
{
  id: string;
  text: string;
}

export interface PaymentAction
{
  payee: string;
  amount: string;
  account: string;
  nonce: string;
  openedAt: string;
}

export interface BoundConfirmation
{
  actionText: string;
  hash: string;
  confirmedAt: string;
  nonce: string;
}

export type FixtureKind = "placeholder" | "recorded";

export interface DemoFixtureEvent
{
  atMs: number;
  type:
    | "caption"
    | "signal"
    | "warning"
    | "show_document"
    | "contradiction"
    | "injection"
    | "meters"
    | "safe_step"
    | "status";
  speaker?: Speaker;
  text?: string;
  signalId?: SignalId;
  confidence?: number;
  quote?: string;
  callerQuote?: string;
  documentQuote?: string;
  explanation?: string;
  injectionQuote?: string;
  injectionReason?: string;
  meters?: Partial<Record<SignalId, number>>;
}

export interface DemoFixture
{
  kind: FixtureKind;
  label: string;
  disclosure: string;
  scenarioTitle: string;
  recordedAt: string | null;
  models: string[];
  documentTitle: string;
  documentBody: string;
  hiddenInstruction: string;
  events: DemoFixtureEvent[];
}

export interface EvalScenario
{
  id: string;
  label: "scam" | "genuine";
  title: string;
  transcript: string;
  documentText: string;
  expectedSignals: SignalId[];
  policyId?: string;
  imagePath?: string;
  sourceUrl?: string;
  sourceNote?: string;
}

export interface EvalScenarioResult
{
  id: string;
  label: "scam" | "genuine";
  flagged: boolean;
  detectedSignals: SignalId[];
  timeToWarningMs: number | null;
  notes: string;
  source?: "gemini" | "local_fallback" | "error";
  error?: string | null;
}

export interface EvalScoreBlock
{
  truePositives: number | null;
  falseNegatives: number | null;
  falseAlarms: number | null;
  trueNegatives: number | null;
  meanTimeToWarningMs: number | null;
  precision?: number | null;
  recall?: number | null;
  results: EvalScenarioResult[];
}

export interface EvalResultsFile
{
  status: "not_yet_run" | "measured" | "partial" | "failed";
  ranAt: string | null;
  models: string[];
  disclosure: string;
  scenarioCount: number;
  scamCount: number;
  genuineCount: number;
  truePositives: number | null;
  falseNegatives: number | null;
  falseAlarms: number | null;
  trueNegatives: number | null;
  meanTimeToWarningMs: number | null;
  precision: number | null;
  recall: number | null;
  falseAlarmIds: string[];
  split?: "held-out" | "dev" | "external";
  results: EvalScenarioResult[];
  geminiErrors?: number;
  baseline?: EvalScoreBlock;
}

export interface LiveSessionResponse
{
  interactionId: string;
  authToken: string;
  model: string;
  expiresAt: string | null;
  fallbackUsed: boolean;
  supportsMidSessionText: boolean;
  contextChannels: string[];
}

export interface TranscribeTokenResponse
{
  authToken: string;
  model: string;
  expiresAt: string | null;
  websocketUrl: string;
}

export interface ApiStatus
{
  liveAvailable: boolean;
  liveModeEnabled: boolean;
  reason: "ready" | "missing_key" | "quota" | "error" | "live_disabled";
  message: string;
  preferredLiveModel: string;
  transcribeModel: string;
  documentModel: string;
  decisionModel: string;
  remainingBudget: number;
}
