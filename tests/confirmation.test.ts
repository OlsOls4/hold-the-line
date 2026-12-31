import { describe, expect, it } from "vitest";
import { SAFE_ACTION_TEXT } from "../src/shared/constants";
import {
  bindConfirmation,
  bindPaymentAction,
  confirmationMatches,
  hashActionText,
  paymentActionMatches,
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

  it("rejects a payment look if the amount or nonce changed", async () =>
  {
    const action = {
      payee: "Safe Holdings",
      amount: "£2,400.00",
      account: "12345678",
      nonce: "nonce-1",
      openedAt: "2026-12-31T20:00:00.000Z",
    };
    const confirmation = await bindPaymentAction(action);
    await expect(paymentActionMatches(confirmation, action)).resolves.toBe(true);
    await expect(
      paymentActionMatches(confirmation, { ...action, amount: "£1.00" }),
    ).resolves.toBe(false);
    await expect(
      paymentActionMatches(confirmation, { ...action, nonce: "nonce-2" }),
    ).resolves.toBe(false);
  });
});
