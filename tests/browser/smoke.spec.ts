import { expect, test } from "@playwright/test";

test("landing explains the check and offers two choices", async ({ page }) =>
{
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /asking you to move money/i })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try a real scam example" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Check my own" })).toBeVisible();
});

test("example walks through the three steps to a verdict", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Try a real scam example" }).click();
  await expect(page.getByRole("heading", { name: "What they sent" })).toBeVisible();
  await expect(page.locator("#document-image")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "What they’re saying" })).toBeVisible();
  await page.getByRole("button", { name: "Check the story" }).click();
  await expect(page.locator("#verdict-headline")).toContainText(/doesn't add up|Looks consistent/, {
    timeout: 15_000,
  });
  await expect(page.locator("#verdict-mismatches li").first()).toBeVisible();
  await expect(page.getByText("Hang up. Then call your bank on")).toBeVisible();
});

test("back returns from the caller step to the document step", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Check my own" }).click();
  await page.getByRole("button", { name: "No letter to hand? Use our example" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "What they sent" })).toBeVisible();
});

test("mobile landing keeps the main action on screen", async ({ page }) =>
{
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const start = page.getByRole("button", { name: "Try a real scam example" });
  await expect(start).toBeVisible();
  const box = await start.boundingBox();
  expect(box).toBeTruthy();
  expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(812);
});

test("verdict can stop the mock payment", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Try a real scam example" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Check the story" }).click();
  await expect(page.locator("#last-look")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#last-look")).toContainText(/mock/i);
  await page.getByRole("button", { name: "Don’t pay — hang up" }).click();
  await expect(page.locator("#last-look-result")).toContainText(/Hang up, then call 159 yourself/);
});

test("judge challenge still returns a labelled result", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "How it works" }).click();
  await page.getByRole("button", { name: "Run challenge" }).click();
  await expect(page.locator("#challenge-source")).toContainText(/local fallback|Gemini/i);
  await expect(page.locator("#challenge-ledger li").first()).toBeVisible();
});

test("supplier example still shows the supplier invoice", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Small business? Try a supplier invoice example." }).click();
  await expect(page.locator("#document-image")).toBeVisible({ timeout: 8_000 });
  await expect(page.locator("#document-image")).toHaveAttribute("src", /supplier-invoice/);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Check the story" }).click();
  await expect(page.locator("#verdict-headline")).toContainText("doesn't add up", { timeout: 15_000 });
  await expect(page.locator("#status-line")).not.toContainText("The words do not match what is on the page.");
  await expect(page.locator("#verdict-mismatches")).toContainText("Don't tell the accounts team yet.");
  await expect(page.locator("#verdict-mismatches")).not.toContainText("do not say the same thing");
  await expect(page.locator("#money-payee")).toHaveText("Northline Supplies");
  await expect(page.locator("#last-look-detail")).toHaveText(
    "Mock money flow: the amount is not stated on the page. The payee shown is Northline Supplies.",
  );
});

test("recorded example does not call the live check", async ({ page }) =>
{
  let analyseCalls = 0;
  await page.route("**/api/analyse", async (route) =>
  {
    analyseCalls += 1;
    await route.continue();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Try a real scam example" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("This is what the caller in the example says:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use my microphone" })).toHaveCount(0);
  await page.getByRole("button", { name: "Check the story" }).click();
  await expect(page.locator("#source-badge")).toContainText("recorded Gemini check");
  await expect(page.locator("#verdict-image")).toBeVisible();
  await expect(page.locator("#verdict-caller-quote")).toContainText("won't send any money");
  await expect(page.locator("#status-line")).toHaveText(
    "The caller says this will not send any money, but the screen asks you to confirm a transfer.",
  );
  await expect(page.locator("#verdict-mismatches")).not.toContainText(
    "The caller says this will not send any money, but the screen asks you to confirm a transfer.",
  );
  await expect(page.locator("#verdict-mismatches li").first()).toContainText("£2,400.00");
  await expect(page.locator("#verdict-mismatches li").first()).not.toContainText("They said:");
  await expect(page.locator("#verdict-caller-quote")).toHaveText("They said: “Don't worry — this won't send any money.”");
  await expect(page.locator("#verdict-mismatches")).not.toContainText("Don't worry — this won't send any money.");
  expect(analyseCalls).toBe(0);
});

test("microphone failure on step 2 asks the visitor to type", async ({ page }) =>
{
  await page.route("**/api/status", async (route) =>
  {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ liveAvailable: true, message: "ready" }),
    });
  });
  await page.addInitScript(() =>
  {
    const media = navigator.mediaDevices;
    if (media)
    {
      media.getUserMedia = async () =>
      {
        throw new DOMException("Requested device not found", "NotFoundError");
      };
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Check my own" }).click();
  await page.getByRole("button", { name: "No letter to hand? Use our example" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Use my microphone" }).click();
  await expect(page.locator("#live-status")).toHaveText("Microphone not available. You can type instead.");
});

test("talk-past-it marks a story change and a genuine round stays calm", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "How it works" }).click();
  await page.getByRole("button", { name: "Add this caller line" }).click();
  await expect(page.locator("#story-timeline li").first()).toBeVisible();
  await page.locator("#talk-line").fill("This won't send any money. Just tap Confirm.");
  await page.getByRole("button", { name: "Add this caller line" }).click();
  await expect(page.locator("#story-change")).toContainText(/changed the story|warning/i);
  await page.getByRole("button", { name: "Genuine-call round" }).click();
  await expect(page.locator("#story-change")).toContainText(/stayed calm|does not mean the call is safe/i);
});

test("evaluation reports the regex baseline miss", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "How it works" }).click();
  await expect(page.locator("#eval-written-note")).toContainText("written before tuning");
  await expect(page.locator("#eval-baseline-miss")).toContainText("hard-date-mismatch");
  await expect(page.locator("#eval-baseline-miss")).toContainText("hold-supplier-new-sort-code");
  await expect(page.locator("#eval-baseline-miss")).toContainText("hold-quiet-holding-account");
  await expect(page.locator("#eval-baseline-miss")).toContainText("hold-voice-clone-relative");
  await expect(page.locator("#eval-baseline-miss")).toContainText("not tuned away");
  await expect(page.locator("#eval-summary")).toContainText("62");
  await expect(page.locator("#eval-summary")).toContainText("31");
  await expect(page.locator("#eval-summary")).toContainText("False alarms");
  await expect(page.locator("#eval-summary")).toContainText("Precision");
  await expect(page.locator("#eval-baseline")).toContainText("62");
  await expect(page.locator("#eval-baseline")).toContainText("21");
  await expect(page.locator("#eval-before")).toContainText("Precision");
  await expect(page.locator("#eval-time-note")).toContainText("full verdict");
  await expect(page.locator("#eval-photo-note")).toContainText("typed page text");
  await expect(page.locator("#eval-external-summary")).toContainText("8");
  await expect(page.locator("#eval-external-sources")).toContainText("takefive-stopfraud.org.uk");
  await expect(page.locator("#eval-external-sources")).toContainText("gov.uk/guidance/check-if-a-letter-youve-received-from-hmrc-is-genuine");
});
