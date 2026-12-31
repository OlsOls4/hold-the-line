# Hold the Line: See Through the Story

A camera-first companion for a suspected scam call. Put a laptop or tablet beside the speakerphone, point it at the letter or phone screen, and check what the caller says against what the document shows.

The app never says a call is safe. Every warning ties an exact caller quote to an exact document or screen quote.

## Setup in under 5 minutes

```bash
npm install
npm test
npm run eval:local
npm run dev
```

Open `http://127.0.0.1:8787`. Replay and typed challenge checks work with no key.

Live Gemini calls stay **off** by default:

```bash
# Server-side only. Never put the key in client code or commit it.
export GEMINI_API_KEY=your_key_here
export LIVE_MODE_ENABLED=false
export LIVE_DAILY_BUDGET=20
npm run dev
```

`LIVE_MODE_ENABLED` must stay false on a public UK, EEA or Swiss deployment until the Gemini project is on Paid Services. The Gemini API Additional Terms say: “You may use only Paid Services when making API Clients available to users in the European Economic Area, Switzerland, or the United Kingdom.”

## What to try

1. **Play staged replay.** At about 0:07 the caller says “this won't send any money” while the phone screen shows “Confirm transfer”. A red link joins the two quotes.
2. **Judge challenge.** Type fictional caller lines or swap the document. No microphone needed. While live mode is off, this is a local evidence check and the page says so.
3. **Supplier policy.** Switch the policy to a supplier changing bank details.
4. **Eval.** `/` then Eval shows measured local-ledger results on the disclosed synthetic scenarios, and Gemini results only after `npm run eval` has actually run.

## Architecture

```mermaid
flowchart LR
  Browser[Browser UI]
  Server[Node server]
  Gemini[Gemini API]
  Fixtures[Replay JSON]
  Ledger[Local evidence ledger]

  Browser -->|Replay| Fixtures
  Browser -->|Typed challenge| Server
  Server --> Ledger
  Browser -->|Local ledger| Ledger
  Server -->|Only if LIVE_MODE_ENABLED and budget remain| Gemini
  Browser -->|Ephemeral token, if gated on| Gemini
```

Default live path, when enabled: camera stays on the device, microphone audio goes to `gemini-transcribe-live-1`, and Helium can read one photo or screenshot. Duplex (`gemini-live-duplex-1`) is optional.

## How we use the Gemini API

Verified on 31 December 2026 from the official Gemini API docs:

- Default transcription: `gemini-transcribe-live-1` on the Live API (`BidiGenerateContent`), text modality, 16 kHz PCM. Free-tier TPM is listed as 50,000; RPM and RPD are listed as “Not set”.
- Optional conversation: `gemini-live-duplex-1`, falling back to `gemini-live-1`.
- Documents and photos: `gemini-helium`, with free-tier fallbacks.
- Calibrated checks: `gemini-decision-2`.
- The long-lived key stays on the server. The browser only receives a short-lived token, and only when `LIVE_MODE_ENABLED` is true.

Public visitor input is not sent to Gemini while the flag is off. Replay fixtures marked placeholder are not real Gemini output.

## Replay, recording, evaluation

- `public/fixtures/replay-demo.json` and `replay-supplier.json` are **placeholders**, labelled as such.
- `npm run record` writes a real recorded fixture only when `GEMINI_API_KEY` is set.
- `npm run eval:local` measures the local ledger on the disclosed synthetic scenarios.
- `npm run eval` writes Gemini results only when a key is set. Until then `eval-results.json` stays `not_yet_run`.

## Disclosures

- Evaluation scenarios are synthetic and labelled. They are not real calls.
- Placeholder replays are staged. They are not recorded Gemini output.
- If no warning is found, the app says: “No warning signs found in what I heard. This does not mean the call is safe.”
- UK help: hang up and call **159**, or [Report Fraud](https://www.reportfraud.police.uk/).
- Libraries: `@google/genai`, Vite, Vitest, TypeScript.

## Deploy

The Node server serves the Vite build and the API. Set `GEMINI_API_KEY` only if you also decide to turn live mode on. A public URL needs no login. Judges can use Replay and Challenge without a key.
