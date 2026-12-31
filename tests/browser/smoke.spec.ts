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
