import { describe, expect, it } from "vitest";
import { findContradictions, quotesContradict } from "../src/shared/contradiction";

describe("contradiction matching", () =>
{
  it("matches the denied-payment showstopper", () =>
  {
    const found = findContradictions(
      "This won't send any money.",
      "Confirm transfer",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.callerQuote.toLowerCase()).toContain("won't send any money");
    expect(found[0]?.documentQuote.toLowerCase()).toContain("confirm transfer");
  });

  it("matches the showstopper money contradiction", () =>
  {
    const found = findContradictions(
      "We'd never ask you to move your money.",
      "Move your funds to a safe account immediately.",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.callerQuote.toLowerCase()).toContain("never ask you to move");
    expect(found[0]?.documentQuote.toLowerCase()).toContain("safe account");
  });

  it("matches a code contradiction", () =>
  {
    const found = findContradictions(
      "We will never ask for your PIN.",
      "Reply with your one-time code.",
    );
    expect(found.length).toBeGreaterThan(0);
  });

  it("does not invent a contradiction when both sides agree", () =>
  {
    const found = findContradictions(
      "Please hang up and call the number on your card.",
      "Call the number on your card. We will never ask for your PIN.",
    );
    expect(found).toHaveLength(0);
  });

  it("checks a pair of quotes", () =>
  {
    expect(
      quotesContradict(
        "we'd never ask you to move money",
        "move your funds to a safe account",
      ),
    ).toBe(true);
  });
});
