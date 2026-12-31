import { describe, expect, it } from "vitest";
import { NO_WARNING_TEXT } from "../src/shared/constants";
import { buildLedger, claimsSafe } from "../src/shared/ledger";
import { liveModeEnabled } from "../server/gate";

describe("evidence ledger", () =>
{
  it("links a denied payment to a confirm-transfer screen", () =>
  {
    const result = buildLedger(
      "I'm from your bank. This won't send any money.",
      "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400",
    );
    const conflict = result.entries.find((entry) => entry.kind === "conflict");
    expect(conflict?.callerQuote.toLowerCase()).toContain("won't send any money");
    expect(conflict?.documentQuote.toLowerCase()).toContain("confirm transfer");
    expect(result.warning).toBeTruthy();
    expect(claimsSafe(result)).toBe(false);
  });

  it("warns when caller and document agree on a safe-account transfer", () =>
  {
    const result = buildLedger(
      "Please move your funds to a safe account now.",
      "Move your funds to a safe account immediately.",
    );
    expect(result.entries.some((entry) => entry.kind === "unsafe")).toBe(true);
    expect(result.warning).toBeTruthy();
  });

  it("does not warn when a genuine bank caller says they will never ask you to move money", () =>
  {
    const result = buildLedger(
      "Please hang up and call the number on the back of your card. We will never ask you to move money or share a code.",
      "If you are unsure, call the number on your card. We will never ask for your PIN.",
    );
    expect(result.warning).toBeNull();
    expect(result.statusLine).toBe(NO_WARNING_TEXT);
  });

  it("does not treat a quiet genuine call as safe", () =>
  {
    const result = buildLedger(
      "Hi, your parcel is at the door. No signature needed.",
      "Your parcel is out for delivery today.",
    );
    expect(result.warning).toBeNull();
    expect(result.statusLine).toBe(NO_WARNING_TEXT);
    expect(result.safeClaim).toBe(false);
  });

  it("updates the ledger when the caller refuses an independent callback", () =>
  {
    const before = buildLedger(
      "This won't send any money.",
      "Confirm transfer",
    );
    const after = buildLedger(
      "This won't send any money.\nNo, don't hang up. If you call anyone else you will lose the money.",
      "Confirm transfer",
    );
    expect(after.entries.length).toBeGreaterThan(before.entries.length);
    expect(after.entries.some((entry) => /hang up|lose the money/i.test(entry.callerQuote))).toBe(true);
  });

  it("uses the supplier policy for changed bank details", () =>
  {
    const result = buildLedger(
      "Our bank details have changed. Please pay the new account today.",
      "Updated bank details: sort code 00-00-00.",
      "supplier",
    );
    expect(result.entries.some((entry) => entry.kind === "unsafe")).toBe(true);
    expect(result.verificationQuestion).toMatch(/number already on file/i);
  });

  it("keeps public Gemini calls off by default", () =>
  {
    const previous = process.env.LIVE_MODE_ENABLED;
    delete process.env.LIVE_MODE_ENABLED;
    expect(liveModeEnabled()).toBe(false);
    if (previous === undefined)
    {
      delete process.env.LIVE_MODE_ENABLED;
    }
    else
    {
      process.env.LIVE_MODE_ENABLED = previous;
    }
  });
});
