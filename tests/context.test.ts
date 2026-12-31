import { describe, expect, it } from "vitest";
import { LIVE_MODEL_DUPLEX, LIVE_MODEL_TURN } from "../src/shared/constants";
import {
  buildSilentSeed,
  chooseContextChannel,
  planStructuredContext,
  supportsMidSessionText,
} from "../src/shared/context";

describe("structured context for Live sessions", () =>
{
  it("does not offer mid-session text turns on Duplex", () =>
  {
    const plan = planStructuredContext(LIVE_MODEL_DUPLEX);
    expect(plan.channels).toEqual([
      "create_time_silent_seed",
      "video_frame",
      "tool_result",
    ]);
    expect(supportsMidSessionText(LIVE_MODEL_DUPLEX)).toBe(false);
    expect(chooseContextChannel(LIVE_MODEL_DUPLEX, true)).toBe("video_frame");
  });

  it("allows a text turn on Live 1 after the session has started", () =>
  {
    expect(supportsMidSessionText(LIVE_MODEL_TURN)).toBe(true);
    expect(chooseContextChannel(LIVE_MODEL_TURN, true)).toBe("mid_session_text_turn");
    expect(planStructuredContext(LIVE_MODEL_TURN).channels).toContain("mid_session_text_turn");
  });

  it("seeds context silently before the session starts", () =>
  {
    expect(chooseContextChannel(LIVE_MODEL_DUPLEX, false)).toBe("create_time_silent_seed");
    expect(buildSilentSeed("hello")).toEqual({
      input: "hello",
      input_mode: "silent",
    });
  });
});
