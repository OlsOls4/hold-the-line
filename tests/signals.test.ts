import { describe, expect, it } from "vitest";
import {
  applySignalHit,
  createEmptyMeters,
  detectSignals,
  hasActiveWarning,
} from "../src/shared/signals";

describe("scam-signal logic", () =>
{
  it("flags a secrecy request", () =>
  {
    const hits = detectSignals("Please don't tell anyone about this call.", 6000);
    expect(hits.some((hit) => hit.id === "secrecy")).toBe(true);
  });

  it("flags a safe-account transfer", () =>
  {
    const hits = detectSignals("Move your funds to a safe account now.", 1000);
    expect(hits.some((hit) => hit.id === "safe_account")).toBe(true);
  });

  it("flags remote access, gift cards and one-time codes", () =>
  {
    const text = "Install AnyDesk, buy gift cards, and read me the 6-digit code.";
    const ids = detectSignals(text, 0).map((hit) => hit.id);
    expect(ids).toEqual(expect.arrayContaining(["remote_access", "gift_card_crypto", "otp"]));
  });

  it("stays quiet on a genuine delivery call", () =>
  {
    const hits = detectSignals(
      "Hi, I'm your delivery driver. Is it all right to leave the parcel by the side gate?",
      0,
    );
    expect(hits).toHaveLength(0);
  });

  it("raises a meter and marks a warning", () =>
  {
    const meters = applySignalHit(createEmptyMeters(), {
      id: "secrecy",
      quote: "don't tell anyone",
      source: "heuristic",
      confidence: 0.9,
      atMs: 6000,
    });
    const secrecy = meters.find((meter) => meter.id === "secrecy");
    expect(secrecy?.active).toBe(true);
    expect(hasActiveWarning(meters)).toBe(true);
  });
});
