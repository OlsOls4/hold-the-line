# Hold the Line: See Through the Story

Hold the Line is a live call-safety companion. While someone is on the phone, it checks what the caller says against the letter, invoice or phone screen in front of you, and marks the words that do not match. The image is evidence for that check. The product is the call check, and the app never says a call is safe.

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

`LIVE_MODE_ENABLED` must stay false on a public UK, EEA or Swiss deployment until the Gemini project is on Paid Services. The Gemini API Additional Terms say: “You may use only Paid Services when making API Clients available to users in the European Economic Area, Switzerland, or the United Kingdom.” On the published app, live mode turns on when `GEMINI_API_KEY` is present and `LIVE_MODE_ENABLED` is not explicitly false. The published daily budget defaults to 300 calls and is stored persistently. The count resets at midnight Pacific time. On 1 January 2027 the published cap is 1200, because 900 attempts were already counted that day, which leaves 300 fresh attempts. Each visitor address may start 30 live requests an hour.

## Demo video

```bash
npm run dev
npm run video
```

The cut is driven by `video/shot-list.json` and writes `public/demo/hold-the-line-demo.mp4`. The bank and supplier scenes use the recorded Gemini fixtures. `baseUrl` points at the published app so the poisoned-letter check is a live Gemini result. Narration uses `GEMINI_API_KEY` on the machine that records the cut.

## What to try

1. **Try a real scam example.** Three steps: what they sent, what they are saying, then the check. The example caller says the tap will not send money, while the phone screen says Confirm transfer.
2. **Check my own.** Add a photo or type what the page says, then type what the caller is saying.
3. **How it works.** Judge challenge, supplier example, talk-past-it and evaluation live here. While live mode is off, every warning is labelled as a local check, not Gemini.
4. **Eval.** The judges page shows the regex baseline and Gemini results separately. Gemini numbers appear only after `npm run eval` has actually measured them.

## Architecture

```mermaid
flowchart LR
  Browser[Browser UI]
  Server[Node server]
  Gemini[Gemini API]
  Budget[Persistent daily budget]
  Fixtures[Replay JSON]

  Browser -->|Replay| Fixtures
  Browser -->|Challenge, camera frame, live transcript| Server
  Server --> Budget
  Server -->|Helium structured cross-check, then Decision 2| Gemini
  Server -->|Labelled local fallback if Gemini is off or fails| Browser
  Browser -->|Ephemeral transcription token, if gated on| Gemini
```

## How we use the Gemini API

Verified on 31 December 2026 from the official Gemini API docs:

- **Cross-check:** `gemini-helium` with structured JSON output. The request contains the caller transcript and the document text or image. The model returns claims, verbatim quotes, and `box_2d` coordinates on a 0–1000 grid. Code then checks that every displayed quote exists in the source text.
- **Calibrated checks:** `gemini-decision-2` asks one yes/no question per scam signal over the same caller and document text.
- **Transcription:** `gemini-transcribe-live-1` on the Live API, text modality, 16 kHz PCM. The browser receives a short-lived token only when live mode is on.
- Cross-check fallbacks, used on a 429 or if the preferred model is unavailable: `gemini-3.5-flash-lite`, then `gemini-4-hydrogen`, then `gemini-3.8-flash`. The model that actually answered is named in the provenance label.
- Decision fallback: `gemini-decision-1`.
- If every cross-check model is rate-limited, the page keeps working and shows the labelled local fallback.
- The long-lived key stays on the server.

Regex rules remain as a labelled offline fallback and as the evaluation baseline. They are not the reasoning core when Gemini is available.

## Replay, recording, evaluation

- `public/fixtures/replay-demo.json` and `replay-supplier.json` are **placeholders**, labelled as such. They show real document images, not HTML props.
- `npm run record` writes `recorded-bank.json` and `recorded-supplier.json` only when `GEMINI_API_KEY` is set. The UI loads those files when they exist and badges them `recorded Gemini run, <date>`.
- `npm run eval:local` measures the regex baseline on the held-out synthetic set. The current measured run on 62 scenarios is TP 21, FN 10, FA 0, TN 31; precision 1.000, recall 0.677. The misses are `hard-date-mismatch`, `hold-tech-support-remote`, `hold-police-safe-account`, `hold-supplier-new-sort-code`, `hold-quiet-holding-account`, `hold-quiet-read-code`, `hold-quiet-screen-share`, `hold-quiet-invoice-redirect`, `hold-quiet-secret-rent` and `hold-voice-clone-relative`. They are reported, not tuned away.
- Round 11 live checks on 1 January 2027 at 16:25 UTC: typed full-verdict median 6.459 s, with Gemini evidence at a median 6.317 s; photo full-verdict median 7.776 s. Raw runs are in `public/fixtures/latency-runs.json`.
- `npm run eval` writes Gemini results only when a key is set. Failed calls are marked `partial` or `failed`, never `measured`. The held-out re-run on 62 scenarios, measured 1 January 2027 at 14:53 UTC, is TP 31, FN 0, FA 0, TN 31; precision 1.000, recall 1.000; mean time to warning 7903 ms. Mean time to warning is the time to the full verdict. Five of those cases sent a photo and empty document text. On those synthetic photo cases, the regex baseline still used the typed page text.
- `npm run eval:external` measures a separate external held-out set of 8 cases staged from public pages. It was run once on 1 January 2027 at 16:19 UTC, with no tuning afterwards. Gemini: TP 4, FN 0, FA 0, TN 4; precision 1.000, recall 1.000; mean time to the full verdict 8645 ms. Regex, with Tesseract OCR on the two photo cases: TP 2, FN 2, FA 0, TN 4; precision 1.000, recall 0.500. The regex misses are `ext-reportfraud-courier` and `ext-hmrc-gift-vouchers`.

## Gemini write-up

Hold the Line checks a caller against a physical letter, invoice or phone screen. The browser sends the heard or typed caller lines, plus the document text or a camera frame, to the server. If live mode is on, the server asks `gemini-helium` for a structured cross-check: caller identity, requested action, and claims marked supported, contradicted, unsafe, unknown or injected. Each claim carries exact quotes and, when an image was sent, a bounding box. The server drops any quote that is not present verbatim in the transcript or document. In parallel it asks `gemini-decision-2` for calibrated yes/no scores on secrecy, urgency, threats, safe-account requests, remote access, gift cards or crypto, and one-time codes. If Gemini is off, over budget, or fails, the same screen shows a local fallback and says so. Live listening uses `gemini-transcribe-live-1`. Evaluation uses a held-out synthetic set of 62 cases. A separate external set of 8 cases was staged from public guidance pages, not real calls. Gemini scored 4 true positives, 0 false negatives, 0 false alarms and 4 true negatives. Regex, with OCR on the photo cases, scored 2 true positives, 2 false negatives, 0 false alarms and 4 true negatives. Placeholder replays are staged. No real-user study is claimed.

## Disclosures

- Evaluation scenarios are synthetic or staged from public pages, and labelled. They are not real calls.
- External photo cases give Gemini the image. The regex baseline receives Tesseract OCR of the same image. Synthetic photo cases still give regex the typed page text.
- Placeholder replays are staged. They are not recorded Gemini output.
- If no warning is found, the app says: “No warning signs found in what I heard. This does not mean the call is safe.”
- UK help: hang up, then call **159** yourself, or [Report Fraud](https://www.reportfraud.police.uk/).
- The last-look animation is a mock-up. The app does not control a bank.
- Libraries: `@google/genai`, Vite, Vitest, Playwright, TypeScript.

## Deploy

The Node server serves the Vite build and the API. The daily budget is stored in `data/budget.json` locally, and in Postgres when `DATABASE_URL` is set. A Grok Build publish declares that database in `cursor-app.json`. `wrangler.toml` is an optional Cloudflare Worker config with a Durable Object budget; the Worker currently serves the labelled local fallback, and the Node server remains the live Gemini path.

Set `GEMINI_API_KEY` only if you also decide to turn live mode on. Replay and Challenge work without a key.
