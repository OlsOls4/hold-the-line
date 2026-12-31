import { localFallbackAnalysis } from "../src/shared/analysis";
import { confirmPaymentLook, openPaymentLook } from "../server/looks";
import type { PaymentAction } from "../src/shared/types";

interface Env
{
  ASSETS: { fetch(request: Request): Promise<Response> };
  BUDGET: DurableObjectNamespace;
  GEMINI_API_KEY?: string;
  LIVE_MODE_ENABLED?: string;
  LIVE_DAILY_BUDGET?: string;
}

/**
 * @brief Durable Object that keeps the daily Gemini call budget.
 */
export class BudgetStore
{
  constructor(private readonly state: DurableObjectState) {}

  /**
   * @brief Read or increment today's used-call count.
   * @param request Incoming Durable Object request
   */
  async fetch(request: Request): Promise<Response>
  {
    const url = new URL(request.url);
    const dayKey = url.searchParams.get("day") || "";
    const limit = Number(url.searchParams.get("limit") || "20");
    const stored = (await this.state.storage.get<{ dayKey: string; used: number }>("budget")) ?? {
      dayKey,
      used: 0,
    };
    const current = stored.dayKey === dayKey ? stored : { dayKey, used: 0 };
    if (request.method === "POST")
    {
      if (current.used + 1 > limit)
      {
        return Response.json({ allowed: false, remaining: Math.max(0, limit - current.used) });
      }
      current.used += 1;
      await this.state.storage.put("budget", current);
    }
    return Response.json({
      allowed: true,
      remaining: Math.max(0, limit - current.used),
      used: current.used,
    });
  }
}

/**
 * @brief Cloudflare Worker entry. Static assets plus a labelled local fallback.
 * @param request Incoming request
 * @param env Worker bindings
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response>
  {
    const url = new URL(request.url);
    if (url.pathname === "/api/status" || url.pathname === "/api/health")
    {
      const budget = await budgetFetch(env, "GET");
      const live = env.LIVE_MODE_ENABLED === "true" && Boolean(env.GEMINI_API_KEY) && budget.remaining > 0;
      return Response.json({
        liveAvailable: live,
        liveModeEnabled: env.LIVE_MODE_ENABLED === "true",
        reason: live ? "ready" : "live_disabled",
        message: live
          ? "Live Gemini calls can start while the daily budget lasts."
          : "Public Gemini calls are off or the budget is used up. Replay and the labelled local fallback still work.",
        remainingBudget: budget.remaining,
      });
    }

    if (request.method === "POST" && (url.pathname === "/api/analyse" || url.pathname === "/api/challenge"))
    {
      const body = (await request.json()) as {
        callerText?: string;
        documentText?: string;
        policyId?: string;
      };
      const analysis = localFallbackAnalysis(
        body.callerText ?? "",
        body.documentText ?? "",
        body.policyId ?? "bank",
        "Cloudflare Worker fallback. Use the Node server for live Gemini analysis.",
      );
      return Response.json({
        analysis,
        liveGemini: false,
        message: "Local fallback on the Worker. The Node server is the live Gemini path.",
      });
    }

    if (request.method === "POST" && url.pathname === "/api/look")
    {
      const body = (await request.json()) as { payee?: string; amount?: string; account?: string };
      const look = await openPaymentLook({
        payee: body.payee ?? "",
        amount: body.amount ?? "",
        account: body.account ?? "",
      });
      return Response.json(look);
    }

    if (request.method === "POST" && url.pathname === "/api/confirm")
    {
      const body = (await request.json()) as Partial<PaymentAction>;
      const result = await confirmPaymentLook({
        payee: body.payee ?? "",
        amount: body.amount ?? "",
        account: body.account ?? "",
        nonce: body.nonce ?? "",
        openedAt: body.openedAt ?? "",
      });
      return Response.json(result, { status: result.ok ? 200 : 409 });
    }

    return env.ASSETS.fetch(request);
  },
};

/**
 * @brief Ask the Durable Object for the current budget.
 * @param env Worker bindings
 * @param method GET or POST
 */
async function budgetFetch(env: Env, method: "GET" | "POST"): Promise<{ remaining: number }>
{
  const id = env.BUDGET.idFromName("daily");
  const stub = env.BUDGET.get(id);
  const day = new Date().toISOString().slice(0, 10);
  const limit = env.LIVE_DAILY_BUDGET || "20";
  const response = await stub.fetch(`https://budget/internal?day=${day}&limit=${limit}`, { method });
  return (await response.json()) as { remaining: number };
}
