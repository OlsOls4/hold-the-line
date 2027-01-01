export type FixtureKind = "placeholder" | "recorded";

export type SourceKind = "replay" | "challenge" | "eval" | "card";

export interface ShotAction
{
  op: string;
  selector?: string;
  path?: string;
  value?: string;
  name?: string;
  text?: string;
  notText?: string;
  visible?: boolean;
  timeoutMs?: number;
  optional?: boolean;
  file?: string;
  x?: number;
  y?: number;
}

export interface ShotSession
{
  id: string;
  baseUrl?: string;
  enlargeDocument?: boolean;
  compactLayout?: boolean;
  bankFrame?: boolean;
  actions: ShotAction[];
}

export interface ShotCaption
{
  atMs: number;
  durationMs: number;
  text: string;
}

export interface ShotZoom
{
  atMs: number;
  durationMs: number;
  scale: number;
}

export interface ShotScene
{
  id: string;
  kind: "card" | "clip";
  durationMs: number;
  session?: string;
  fromMarker?: string;
  holdMarker?: string;
  holdMs?: number;
  source: SourceKind;
  title?: string;
  subtitle?: string;
  url?: string;
  captions: ShotCaption[];
  zoom?: ShotZoom;
}

export interface ShotList
{
  width: number;
  height: number;
  fps: number;
  baseUrl: string;
  output: string;
  targetMinSeconds: number;
  targetMaxSeconds: number;
  sessions: ShotSession[];
  scenes: ShotScene[];
}

export interface FixtureStatus
{
  bankKind: FixtureKind;
  supplierKind: FixtureKind;
  placeholder: boolean;
  bankLabel: string;
  supplierLabel: string;
  recordedAt: string | null;
}

export interface CaptureMarker
{
  name: string;
  tMs: number;
}

export interface CaptureResult
{
  sessionId: string;
  videoPath: string;
  markers: CaptureMarker[];
}

export interface ResolvedCopy
{
  placeholder: boolean;
  replaySource: string;
  supplierSource: string;
  challengeSource: string;
  evalCaption: string;
  endSubtitle: string;
}
