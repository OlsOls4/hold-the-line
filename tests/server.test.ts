import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startHoldServer } from "../server/index";
import { setGeminiTestOverrides } from "../server/gemini";
import type { Server } from "node:http";

describe("HTTP analysis routes", () =>
{
  let server: Server | null = null;
  let port = 0;

  afterEach(async () =>
  {
    setGeminiTestOverrides(null, null);
    delete process.env.LIVE_MODE_ENABLED;
    delete process.env.GEMINI_API_KEY;
    delete process.env.BUDGET_STORE_PATH;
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

  /**
   * @brief Start the test server on a free port.
   */
  async function boot(): Promise<void>
  {
    port = 18000 + Math.floor(Math.random() * 1000);
    server = await startHoldServer(port);
  }
});
