# Demo video pipeline

`npm run video` records the running app at 1920×1080, then burns in captions, a title card, an end card and zooms. The cut is driven by `video/shot-list.json`.

Start the app first:

```bash
npm run dev
```

Then, in another shell:

```bash
npm run video
```

The cut lands at `public/demo/hold-the-line-demo.mp4`, with a sidecar `video/out/demo-draft.srt`.

## Placeholder and recorded runs

If `public/fixtures/recorded-bank.json` or `recorded-supplier.json` is missing, or either file is still a placeholder, the video keeps a **PLACEHOLDER RUN** watermark and labels the replay as having no Gemini call.

After `npm run record` writes real recorded fixtures, run `npm run video` again. The same command drops the watermark and labels the replay `recorded Gemini run, <date>`.

The cut carries a quiet background bed and a calm British narration under the captions. Narration uses Gemini TTS when `GEMINI_API_KEY` is set.

The staged caller stays labelled on screen for the whole cut. The working app is on screen within the first 10 seconds.
