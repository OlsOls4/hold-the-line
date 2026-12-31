# Submission draft

Draft answers for the Gemini New Year hackathon form. Only claims the current code and the measured runs support are included.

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

**How it works.** Hold the Line is a call-safety check. The first screen asks whether someone on the phone is asking the person to move money, then offers one main action: try a real scam example, or check their own. The check has three steps. First, what they sent: a photo, a screenshot, or the words on the page. Second, what they are saying: typed, or spoken when live listening is on. Third, the verdict: "This doesn't add up" or "Looks consistent", the lines that do not match, one question to ask back, and the safe action: hang up, then call the bank on 159. The app never says a call is safe. When a payment is on the page, a mock-up shows where the money would go. One tap on Don't pay — hang up stops that mock-up. The app does not control a bank.

Judge challenge, the supplier example, talk-past-it, evaluation and the recorded replays sit on How it works, off the main path. A judge can type a conflicting story, a paraphrase, a consistent scam, a genuine callback, or a poisoned letter. UK advice on the page is: hang up, then call 159 yourself, or Report Fraud.

When live mode is on and a server-side key is present, the browser sends the caller lines and the document text or image to the server. The server asks Gemini for a structured cross-check and calibrated yes/no scores, then drops any quote that is not present verbatim. If Gemini is off, over budget, or fails, the same screen shows a labelled local fallback. On the published app, live mode is on while the key is present and the daily budget lasts.

Evaluation uses a held-out synthetic set of 12 scenarios, not real calls. The measured regex baseline is 7 true positives, 1 false negative (`hard-date-mismatch`), 0 false alarms and 4 true negatives. That miss is reported, not tuned away. The measured Gemini run on 31 December 2026 used `gemini-helium` and `gemini-decision-2`, with 0 failed calls: 8 true positives, 0 false negatives, 2 false alarms and 2 true negatives. Mean time to warning was 6488 ms. The two false alarms were `hard-genuine-supplier-known` and `hard-genuine-urgent-delivery`.

## How you used the Gemini API and Google tools

Hold the Line is built so Gemini is the reasoning core when live mode is on. The long-lived key stays on the server. The browser never receives it.

For a typed challenge, a camera frame, or a finished transcript, the server calls `gemini-helium` with structured JSON output. The request contains the caller text and the document text or image. The model returns claims, verbatim quotes, and `box_2d` coordinates on a 0–1000 grid. Code then checks that every displayed quote exists in the source. The server next calls `gemini-decision-2` for calibrated yes/no scores on secrecy, urgency, threats, safe-account requests, remote access, gift cards or crypto, and one-time codes. Live listening uses `gemini-transcribe-live-1` on the Live API. The browser gets a short-lived token only when live mode is on. If `gemini-helium` returns a 429 or is unavailable, the cross-check falls back to `gemini-3.5-flash-lite`, then `gemini-4-hydrogen`, then `gemini-3.8-flash`. The model that answered is named on screen. If every cross-check model is rate-limited, the page shows the labelled local fallback and says replay still works. Decision checks fall back to `gemini-decision-1`.

Regex rules remain a labelled offline fallback and the evaluation baseline. They are not the reasoning core when Gemini is available.

Disclosures: the Gemini client library is `@google/genai`. The app also uses TypeScript, Vite, Vitest and Playwright. Evaluation scenarios and demo callers are synthetic and labelled. On 31 December 2026 the published app recorded a real Gemini bank run and a real Gemini supplier run. Both used `gemini-helium` and `gemini-decision-2`, and both raised the payment warning. The older placeholder fixtures remain in the repository and are labelled as placeholders.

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

https://hold-the-line-2c88.apps.grok.bot

## Public repository

https://github.com/OlsOls4/hold-the-line

## Demo video

Local draft: `video/out/demo-draft.mp4`, 102.08 seconds. **Pending** a public YouTube, Vimeo or Loom link. The draft is recorded from the published app on the three-step design. Recorded Gemini fixtures are present, so the draft does not carry the placeholder watermark.

## Team members

Olly McBride
