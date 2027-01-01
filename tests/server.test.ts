import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { handlePublishedApi, startHoldServer } from "../server/index";
import { setGeminiTestOverrides } from "../server/gemini";
import { readBudget, resetBudgetQueue } from "../server/budget-store";
import { resetPaymentLooks } from "../server/looks";
import type { Server } from "node:http";

describe("HTTP analysis routes", () =>
{
  let server: Server | null = null;
  let port = 0;

  afterEach(async () =>
  {
    setGeminiTestOverrides(null, null);
    resetPaymentLooks();
    resetBudgetQueue();
    delete process.env.LIVE_MODE_ENABLED;
    delete process.env.GEMINI_API_KEY;
    delete process.env.BUDGET_STORE_PATH;
    delete process.env.LIVE_DAILY_BUDGET;
    delete process.env.HOLD_PUBLISHED_RUNTIME;
    delete process.env.CURSOR_APP_ID;
    if (server)
    {
      await new Promise<void>((resolve, reject) =>
      {
        server?.close((error) => (error ? reject(error) : resolve()));
      });
      server = null;
    }
  });

  it("returns a labelled local fallback for a challenge when live mode is off", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "false";
    await boot();
    const response = await fetch(`http://127.0.0.1:${port}/api/challenge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        callerText: "This won't send any money.",
        documentText: "Confirm transfer",
        policyId: "bank",
      }),
    });
    const body = (await response.json()) as {
      analysis: { source: string; warning: string | null };
      liveGemini: boolean;
    };
    expect(response.status).toBe(200);
    expect(body.liveGemini).toBe(false);
    expect(body.analysis.source).toBe("local_fallback");
    expect(body.analysis.warning).toBeTruthy();
  });

  it("streams a local early-signs line before the final check", async () =>
  {
    process.env.LIVE_MODE_ENABLED = "false";
    await boot();
    const started = Date.now();
    const response = await fetch(`http://127.0.0.1:${port}/api/analyse-stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        callerText: "This won't send any money. Just tap the button.",
        documentText: "Confirm transfer\nPayee: Safe Holdings\nAmount: £2,400.00",
        policyId: "bank",
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type") || "").toContain("text/event-stream");
    const reader = response.body?.getReader();
    expect(reader).toBeTruthy();
    const decoder = new TextDecoder();
    let buffer = "";
    let earlyAt = 0;
    let sawFinal = false;
    while (reader)
    {
      const chunk = await reader.read();
      if (chunk.done)
      {
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      if (!earlyAt && buffer.includes("event: early"))
      {
        earlyAt = Date.now() - started;
      }
      if (buffer.includes("event: final"))
      {
        sawFinal = true;
      }
    }
    expect(earlyAt).toBeGreaterThan(0);
    expect(earlyAt).toBeLessThan(3000);
    expect(buffer).toContain("local-early");
    expect(buffer).toContain("Early signs:");
    expect(buffer).toContain("event: provisional");
    expect(buffer).toContain("Provisional local check");
    expect(buffer).not.toContain("still running");
    expect(buffer).not.toContain("Checking... early signs:");
    expect(buffer).not.toMatch(/call is safe(?!\.)/);
    expect(sawFinal).toBe(true);
  });

  it("counts a mocked Gemini fallback path against the persistent daily budget", async () =>
  {
    const dir = await mkdtemp(join(tmpdir(), "hold-fallback-budget-"));
    process.env.BUDGET_STORE_PATH = join(dir, "budget.json");
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    process.env.LIVE_DAILY_BUDGET = "5";
    setGeminiTestOverrides(
      async () =>
      {
        throw new Error("upstream failed");
      },
      async () =>
      {
        throw new Error("decision failed");
      },
    );
    await boot();
    const response = await fetch(`http://127.0.0.1:${port}/api/analyse`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        callerText: "This won't send any money.",
        documentText: "Confirm transfer",
        policyId: "bank",
      }),
    });
    const body = (await response.json()) as { analysis: { source: string } };
    expect(response.status).toBe(200);
    expect(body.analysis.source).toBe("local_fallback");
    expect((await readBudget()).used).toBe(2);
  });

  it("rejects a last-look confirmation if the amount changed", async () =>
  {
    await boot();
    const opened = await fetch(`http://127.0.0.1:${port}/api/look`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        payee: "Safe Holdings",
        amount: "£2,400.00",
        account: "12345678",
      }),
    });
    const look = (await opened.json()) as {
      payee: string;
      amount: string;
      account: string;
      nonce: string;
      openedAt: string;
    };
    const changed = await fetch(`http://127.0.0.1:${port}/api/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...look, amount: "£1.00" }),
    });
    expect(changed.status).toBe(409);
    const stopped = await fetch(`http://127.0.0.1:${port}/api/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(look),
    });
    expect(stopped.status).toBe(200);
  });

  it("reports quota when the persistent budget is exhausted", async () =>
  {
    const dir = await mkdtemp(join(tmpdir(), "hold-http-"));
    process.env.BUDGET_STORE_PATH = join(dir, "budget.json");
    process.env.LIVE_MODE_ENABLED = "true";
    process.env.GEMINI_API_KEY = "test-key";
    process.env.LIVE_DAILY_BUDGET = "0";
    await boot();
    const status = await fetch(`http://127.0.0.1:${port}/api/status`);
    const body = (await status.json()) as { liveAvailable: boolean; reason: string };
    expect(body.liveAvailable).toBe(false);
    expect(body.reason).toBe("quota");
  });

  it("serves published status and turns live mode on when a key is present", async () =>
  {
    process.env.GEMINI_API_KEY = "test-key";
    port = 19000 + Math.floor(Math.random() * 1000);
    server = createServer((req, res) =>
    {
      void handlePublishedApi(req, res);
    });
    await new Promise<void>((resolve) =>
    {
      server?.listen(port, "127.0.0.1", () => resolve());
    });
    const status = await fetch(`http://127.0.0.1:${port}/api/status`);
    const body = (await status.json()) as {
      liveAvailable: boolean;
      liveModeEnabled: boolean;
      remainingBudget: number;
    };
    expect(status.status).toBe(200);
    expect(body.liveModeEnabled).toBe(true);
    expect(body.liveAvailable).toBe(true);
    expect(body.remainingBudget).toBe(expectedPublishedBudget());
  });

  it("loads the bundled published API with plain Node", async () =>
  {
    const bundled = spawnSync(process.execPath, ["scripts/bundle-api.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    expect(bundled.status).toBe(0);
    const moduleUrl = pathToFileURL(join(process.cwd(), "api", "[...path].js")).href;
    const loaded = (await import(moduleUrl)) as {
      default: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>;
    };
    port = 19100 + Math.floor(Math.random() * 1000);
    server = createServer((req, res) =>
    {
      void loaded.default(req, res);
    });
    await new Promise<void>((resolve) =>
    {
      server?.listen(port, "127.0.0.1", () => resolve());
    });
    const status = await fetch(`http://127.0.0.1:${port}/api/status`);
    expect(status.status).toBe(200);
    const body = (await status.json()) as { liveAvailable: boolean };
    expect(body.liveAvailable).toBe(false);
  });

  /**
   * @brief Start the test server on a free port.
   */
  async function boot(): Promise<void>
  {
    port = 18000 + Math.floor(Math.random() * 1000);
    server = await startHoldServer(port);
  }
});

/**
 * @brief Published cap for the current Pacific day, including the 1 January 2027 restore.
 */
function expectedPublishedBudget(): number
{
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return dayKey === "2027-01-01" ? 1200 : 300;
}
