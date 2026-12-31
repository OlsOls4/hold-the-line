import { afterEach, describe, expect, it } from "vitest";
import { confirmPaymentLook, openPaymentLook, resetPaymentLooks } from "../server/looks";

describe("hash-bound last look", () =>
{
  afterEach(() =>
  {
    resetPaymentLooks();
  });

  it("accepts the exact payee, amount, account and nonce", async () =>
  {
    const look = await openPaymentLook({
      payee: "Safe Holdings",
      amount: "£2,400.00",
      account: "12345678",
    });
    const result = await confirmPaymentLook(look);
    expect(result.ok).toBe(true);
  });

  it("rejects a changed amount or a reused nonce", async () =>
  {
    const look = await openPaymentLook({
      payee: "Safe Holdings",
      amount: "£2,400.00",
      account: "12345678",
    });
    const changed = await confirmPaymentLook({ ...look, amount: "£1.00" });
    expect(changed.ok).toBe(false);
    const first = await confirmPaymentLook(look);
    expect(first.ok).toBe(true);
    const reused = await confirmPaymentLook(look);
    expect(reused.ok).toBe(false);
  });
});
