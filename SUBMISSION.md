# Submission draft

Draft answers for the Gemini New Year hackathon form. Only claims the current code supports are included. Items that still need a live Gemini key are marked **pending**.

## Team name

Olly McBride

## Project title

Hold the Line: See Through the Story

## One-line pitch

Live call-safety companion: while a caller talks, it checks their story against the letter or screen in front of you.

Character count: 118 / 150.

## Project description

**Problem.** Scam calls work by getting someone to trust a story: a bank, a supplier, a payment screen, a request to stay on the line. The dangerous moment is often a tap on Confirm, a shared code, or a changed bank account. Automatic call screening can warn that a call looks suspicious. It does not check whether the caller's words match the letter, invoice or phone screen the person is looking at.

**Who it helps.** People taking a worrying call, including older adults and the relatives who help them, and small-business bookkeepers asked to pay a supplier's "new" account. The examples in the app are fictional and staged.

**How it works.** Hold the Line is a live call-safety companion. The person keeps the call going and, if they have one, holds up the letter, invoice or phone screen. That image is evidence for the call check. The app compares what the caller says with what the document shows, quotes the words that do not match, and never says a call is safe. If nothing worrying is found, it says: "No warning signs found in what I heard. This does not mean the call is safe."

The first screen offers Try live, Judge challenge, Play example and Supplier example. Replay works with no API key. Until recorded Gemini fixtures exist, those replays are labelled placeholders. A judge can type a conflicting story, a paraphrase, a consistent scam, a genuine callback, or a poisoned letter. Results appear beside the challenge controls. Try to talk past it keeps each caller line on a timeline and marks when the story changes. A genuine-call round should stay calm. When a payment is on the page, a last-look mock-up shows where the money would go. One tap on Don't pay — hang up stops that mock-up. The app does not control a bank. UK advice on the page is: hang up, then call 159 yourself, or Report Fraud.

When live mode is on and a server-side key is present, the browser sends the heard or typed caller lines, plus the document text or a camera frame, to the server. The server asks Gemini for a structured cross-check and calibrated yes/no scores, then drops any quote that is not present verbatim. If Gemini is off, over budget, or fails, the same screen shows a labelled local fallback. Public live calls stay off until the key is set and live mode is enabled. **Pending a live key:** recorded Gemini replays, a measured Gemini evaluation, and a public live URL.

Evaluation uses a held-out synthetic set of 12 scenarios, not real calls. The measured regex baseline is 7 true positives, 1 false negative (`hard-date-mismatch`), 0 false alarms and 4 true negatives. That miss is reported, not tuned away. Gemini evaluation has not been run.

## How you used the Gemini API and Google tools

Hold the Line is built so Gemini is the reasoning core when live mode is on. The long-lived key stays on the server. The browser never receives it.

For a typed challenge, a camera frame, or a finished transcript, the server calls `gemini-helium` with structured JSON output. The request contains the caller text and the document text or image. The model returns claims, verbatim quotes, and `box_2d` coordinates on a 0–1000 grid. Code then checks that every displayed quote exists in the source. The server next calls `gemini-decision-2` for calibrated yes/no scores on secrecy, urgency, threats, safe-account requests, remote access, gift cards or crypto, and one-time codes. Live listening uses `gemini-transcribe-live-1` on the Live API. The browser gets a short-lived token only when live mode is on. If `gemini-helium` returns a 429 or is unavailable, the cross-check falls back to `gemini-3.5-flash-lite`, then `gemini-4-hydrogen`, then `gemini-3.8-flash`. The model that answered is named on screen. If every cross-check model is rate-limited, the page shows the labelled local fallback and says replay still works. Decision checks fall back to `gemini-decision-1`.

Regex rules remain a labelled offline fallback and the evaluation baseline. They are not the reasoning core when Gemini is available.

Disclosures: the Gemini client library is `@google/genai`. The app also uses TypeScript, Vite, Vitest and Playwright. Evaluation scenarios and demo callers are synthetic and labelled. Placeholder replays are staged and are not Gemini output. `npm run record` writes recorded bank and supplier fixtures only when a key is set. **Pending a live key:** no recorded Gemini run and no measured Gemini evaluation are in this draft. Google AI Studio was the planned place to create the key. No other Google product is required to run the replay.

This section is written to sit between 150 and 300 words. Recount after any edit.

## Suggested focus area

Communities and daily life

## Models and tools

- `gemini-helium` — structured cross-check, quotes and boxes
- `gemini-decision-2` — calibrated yes/no scam-signal scores
- `gemini-transcribe-live-1` — Live API transcription
- Cross-check fallbacks: `gemini-3.5-flash-lite`, `gemini-4-hydrogen`, `gemini-3.8-flash`
- Decision fallback: `gemini-decision-1`
- `@google/genai`, TypeScript, Vite, Vitest, Playwright, Node 22
- ffmpeg and Playwright for the demo-video pipeline

## Live app URL

**Pending.** No public app URL is published from this draft.

## Public repository

https://github.com/OlsOls4/hold-the-line

## Demo video

Local draft: `video/out/demo-draft.mp4`. **Pending** a public YouTube, Vimeo or Loom link. While the replays are placeholders, the draft carries a PLACEHOLDER RUN watermark.

## Team members

Olly McBride
