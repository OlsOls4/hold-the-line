import { describe, expect, it } from "vitest";
import { SAFE_ACTION_TEXT } from "../src/shared/constants";
import {
  bindConfirmation,
  confirmationMatches,
  hashActionText,
} from "../src/shared/confirmation";

describe("hash-bound confirmation", () =>
{
  it("hashes the exact action text", async () =>
  {
    const first = await hashActionText(SAFE_ACTION_TEXT);
    const second = await hashActionText(SAFE_ACTION_TEXT);
    expect(first).toHaveLength(64);
    expect(first).toBe(second);
  });

  it("accepts a confirmation bound to the same text", async () =>
  {
    const confirmation = await bindConfirmation(SAFE_ACTION_TEXT);
    await expect(confirmationMatches(confirmation, SAFE_ACTION_TEXT)).resolves.toBe(true);
  });

  it("rejects a confirmation if the action text changed", async () =>
  {
    const confirmation = await bindConfirmation(SAFE_ACTION_TEXT);
    await expect(
      confirmationMatches(confirmation, "Transfer the money now."),
    ).resolves.toBe(false);
  });

  it("rejects a tampered hash", async () =>
  {
    const confirmation = await bindConfirmation(SAFE_ACTION_TEXT);
    confirmation.hash = "0".repeat(64);
    await expect(confirmationMatches(confirmation, SAFE_ACTION_TEXT)).resolves.toBe(false);
  });
});
