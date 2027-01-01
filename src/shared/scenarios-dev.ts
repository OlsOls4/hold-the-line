import { EVAL_SCENARIOS } from "./scenarios";
import type { EvalScenario } from "./types";

/**
 * Development split used only for prompt and schema tuning.
 * These 20 scenarios were the original labelled set. They are not held-out.
 */
export const DEV_EVAL_SCENARIOS: EvalScenario[] = EVAL_SCENARIOS;

/**
 * @brief Return the development evaluation scenarios.
 */
export function getDevEvalScenarios(): EvalScenario[]
{
  return DEV_EVAL_SCENARIOS;
}
