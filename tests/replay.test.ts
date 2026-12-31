import { describe, expect, it } from "vitest";
import { parseReplayRun, playReplay, replayBanner, type ReplayClock } from "../src/replay/engine";

describe("timed replay engine", () =>
{
  it("rejects a placeholder that does not say placeholder", () =>
  {
    expect(() =>
      parseReplayRun({
        kind: "placeholder",
        label: "Looks real",
        disclosure: "no",
        events: [],
      }),
    ).toThrow(/placeholder/i);
  });

  it("sorts events by time and plays them in order", async () =>
  {
    const run = parseReplayRun({
      kind: "placeholder",
      label: "PLACEHOLDER fixture",
      disclosure: "Not real Gemini output.",
      title: "Test",
      recordedAt: null,
      models: [],
      events: [
        { atMs: 20, type: "caption", text: "second" },
        { atMs: 5, type: "caption", text: "first" },
      ],
    });
    expect(run.events.map((event) => event.text)).toEqual(["first", "second"]);

    const seen: string[] = [];
    const clock = fakeClock();
    playReplay(
      run,
      (event) =>
      {
        seen.push(event.text || "");
      },
      clock,
    );
    clock.advance(5);
    clock.advance(20);
    expect(seen).toEqual(["first", "second"]);
  });

  it("labels a recorded run separately from a placeholder", () =>
  {
    const recorded = parseReplayRun({
      kind: "recorded",
      label: "Recorded run",
      disclosure: "Captured from Gemini.",
      recordedAt: "2026-12-31T20:00:00.000Z",
      events: [],
      models: ["gemini-helium"],
    });
    expect(replayBanner(recorded)).toContain("recorded Gemini run");
    expect(replayBanner(recorded)).not.toMatch(/placeholder/i);
  });
});

/**
 * @brief Deterministic clock for replay tests.
 */
function fakeClock(): ReplayClock & { advance(ms: number): void }
{
  let now = 0;
  let nextId = 1;
  const jobs: Array<{ id: number; at: number; callback: () => void }> = [];

  return {
    now: () => now,
    schedule: (callback, delayMs) =>
    {
      const id = nextId;
      nextId += 1;
      jobs.push({ id, at: now + delayMs, callback });
      return id;
    },
    cancel: (handle) =>
    {
      const index = jobs.findIndex((job) => job.id === handle);
      if (index >= 0)
      {
        jobs.splice(index, 1);
      }
    },
    advance: (ms) =>
    {
      now += ms;
      const due = jobs.filter((job) => job.at <= now);
      for (const job of due)
      {
        const index = jobs.findIndex((item) => item.id === job.id);
        if (index >= 0)
        {
          jobs.splice(index, 1);
        }
        job.callback();
      }
    },
  };
}
