# Hold the Line

Foundation build for a live Gemini companion. The product concept may still change; this repo currently ships the reusable Live, replay, token and tool-calling pieces.

## Setup in under 5 minutes

```bash
npm install
npm test
npm run dev
```

Open `http://127.0.0.1:8787`. Replay works with no key. Live mode needs a free [Google AI Studio](https://aistudio.google.com/apikey) key in the server environment:

```bash
export GEMINI_API_KEY=your_key_here
npm run dev
```

Never put the key in client code or commit it.

## Architecture

```mermaid
flowchart LR
  Browser[Browser UI]
  Server[Node server]
  Gemini[Gemini API]
  Fixtures[Replay JSON]

  Browser -->|Replay| Fixtures
  Browser -->|POST /api/live/session| Server
  Server -->|create interaction + ephemeral token| Gemini
  Browser -->|WebRTC + auth token| Gemini
  Browser -->|1 FPS JPEG frames| Gemini
  Gemini -->|captions and function_call| Browser
  Browser -->|function_result| Gemini
```

## How structured context enters a Live session

Verified from the official Live Interactions and Duplex guides:

- `gemini-live-duplex-1` accepts streaming audio, 1 FPS JPEG frames, and create-time silent seeding (`input` + `input_mode: "silent"`).
- Duplex does **not** accept mid-session discrete text turns, static files, URI inputs, or documents.
- `gemini-live-1` can also take a discrete text turn mid-session.

So the app seeds known context when the server creates the interaction, shows a page or screen as JPEG frames, and returns structured claims through `function_result`. If Duplex is unavailable or over quota, the server falls back to `gemini-live-1`.

## How we use the Gemini API

- Live: `gemini-live-duplex-1`, falling back to `gemini-live-1`, through the Live Interactions API and interaction-scoped `auth_tokens`.
- Documents: `gemini-helium`, with free-tier fallbacks.
- Calibrated checks: `gemini-decision-2`.
- The long-lived key stays on the server. The browser only receives a short-lived token.

## Replay, recording, evaluation

- `public/fixtures/replay-demo.json` is a **placeholder**, labelled as such.
- `npm run record` writes a real recorded fixture only when `GEMINI_API_KEY` is set.
- `npm run eval` writes measured results only when a key is set. Until then the eval fixture stays `not_yet_run`.

## Disclosures

- Replay fixtures marked placeholder are not real Gemini output.
- Evaluation scenarios, when used, are synthetic and labelled.
- Libraries: `@google/genai`, Vite, Vitest, TypeScript.

## Deploy

The Node server serves the Vite build and the token endpoint. Set `GEMINI_API_KEY` on the host. A public URL needs no login. Free-tier Live quota is small, so judges should be able to use Replay without a key.
