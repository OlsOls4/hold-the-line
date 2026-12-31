import { expect, test } from "@playwright/test";

test("first screen shows live, challenge and example actions", async ({ page }) =>
{
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Try live" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Judge challenge" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play example" })).toBeVisible();
});

test("challenge result appears beside the challenge controls", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Judge challenge" }).click();
  await page.getByRole("button", { name: "Run challenge" }).click();
  await expect(page.locator("#challenge-source")).toContainText(/local fallback|Gemini/i);
  await expect(page.locator("#challenge-ledger li").first()).toBeVisible();
});

test("example replay highlights words on the document image", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Play example" }).click();
  await expect(page.locator("#document-image")).toBeVisible({ timeout: 8_000 });
  await expect(page.locator("#caption-line")).toContainText(/letter dated 12 March|Heard on the call|Placeholder/i, {
    timeout: 8_000,
  });
  await expect(page.locator("#silent-warning")).toBeVisible({ timeout: 12_000 });
  await expect(page.locator("#document-quote-text")).toContainText("Confirm transfer");
});

test("mobile first screen keeps the primary actions visible", async ({ page }) =>
{
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const live = page.getByRole("button", { name: "Try live" });
  await expect(live).toBeVisible();
  const box = await live.boundingBox();
  expect(box).toBeTruthy();
  expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(812);
});

test("supplier example shows the supplier invoice", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Supplier example" }).click();
  await expect(page.locator("#document-image")).toBeVisible({ timeout: 8_000 });
  await expect(page.locator("#document-image")).toHaveAttribute("src", /supplier-invoice/);
});

test("quote cards sit below the document image", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Play example" }).click();
  await expect(page.locator("#document-quote-text")).toContainText("Confirm transfer", { timeout: 12_000 });
  const image = await page.locator("#document-image").boundingBox();
  const quote = await page.locator("#quote-document").boundingBox();
  expect(image).toBeTruthy();
  expect(quote).toBeTruthy();
  expect((quote?.y ?? 0)).toBeGreaterThan((image?.y ?? 0) + (image?.height ?? 0) - 8);
});

test("last look is a labelled mock with one-tap stop", async ({ page }) =>
{
  await page.goto("/");
  await page.getByRole("button", { name: "Play example" }).click();
  await expect(page.locator("#last-look")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#last-look")).toContainText(/mock/i);
  await page.getByRole("button", { name: "Don't pay — hang up" }).click();
  await expect(page.locator("#last-look-result")).toContainText(/Hang up, then call 159 yourself/);
});

test("talk-past-it marks a story change and a genuine round stays calm", async ({ page }) =>
{
  await page.goto("/");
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
  await expect(page.locator("#eval-baseline-miss")).toContainText("hard-date-mismatch");
  await expect(page.locator("#eval-baseline-miss")).toContainText("not tuned away");
});
