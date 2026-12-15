import type { Params } from "./http.ts";
import {
  counselPlan,
  delegable,
  nextRoutine,
  strictRefusal,
  type Step,
} from "./counsel.ts";

/** Diplomacy stays with the agent: a refused treaty or war does not hand the next treaty to the advisers. */
const DIPLOMATIC = new Set([
  "propose_treaty",
  "answer_treaty",
  "declare_war",
  "renounce_alliance",
  "send_tribute",
]);

/** These refusals can also hold for the next round after the turn ends. */
const RECOVERABLE = new Set([
  "move",
  "recruit",
  "build",
  "found_city",
  "upgrade_city",
  "research",
  "advance_age",
  "trade",
  ...DIPLOMATIC,
]);

export function mayRecover(action: string, strict: unknown, open: boolean): boolean {
  if (strictRefusal(strict)) return false;
  if (action === "wait" || action === "end_turn") return open;
  return RECOVERABLE.has(action);
}

function sameStep(step: Step, action: string, body: Params): boolean {
  if (step.action !== action) return false;
  return Object.entries(step.params).every(([key, value]) => {
    const given = body[key];
    return (
      given !== undefined && given !== null && String(given) === String(value)
    );
  });
}

/**
 * The one step the advisers take after a refusal. Diplomacy is passed over when the refused action was itself
 * diplomatic. `end` means nothing useful is left, so the caller ends the turn. `hold` means the turn is over.
 */
export function chooseStep(
  action: string,
  body: Params,
  view: Record<string, unknown>,
): Step | "end" | "hold" {
  const you = view.you as { turnEnded?: boolean } | undefined;
  if (you?.turnEnded) return "hold";
  // A malformed extra parameter must not turn an explicit end into another Order.
  if (action === "end_turn") return "end";
  const plan = counselPlan(view);
  if (DIPLOMATIC.has(action)) return nextRoutine(plan) ?? "end";
  const step = delegable(plan).find(
    (item) =>
      item.action !== "wait" &&
      item.action !== "end_turn" &&
      !sameStep(item, action, body),
  );
  return step ?? "end";
}

export function endStep(view: Record<string, unknown>): Step {
  const planned = counselPlan(view).find((step) => !step.grave && step.action === "end_turn");
  if (planned) return planned;
  const round = view.round;
  const params = typeof round === "number" ? { round: String(round) } : {};
  return {
    action: "end_turn",
    params,
    because: "nothing useful is left this round",
    grave: false,
  };
}

export function holdStep(view: Record<string, unknown>): Step {
  const planned = counselPlan(view).find((step) => step.action === "wait");
  if (planned) return planned;
  return {
    action: "wait",
    params: {},
    because: "your turn is ended; the next round brings fresh orders",
    grave: false,
  };
}

/** A short clause an agent can read aloud. The structured step is `carriedOut`. */
export function phrase(step: Step): string {
  const params = step.params;
  const what = String(params.what ?? "").replaceAll("_", " ");
  switch (step.action) {
    case "end_turn":
      return "ended your turn";
    case "wait":
      return "waited for the next round";
    case "research":
      return `researched ${params.track}`;
    case "advance_age":
      return "advanced the age";
    case "move":
      return `moved an army to ${params.to}`;
    case "build":
      return `built a ${what}`;
    case "recruit":
      return `recruited ${params.unit}`;
    case "found_city":
      return "founded a city";
    case "upgrade_city":
      return "upgraded a city";
    case "trade":
      return "traded at the market";
    case "propose_treaty":
      return `offered a ${params.kind}`;
    case "answer_treaty":
      return `answered a treaty with ${params.answer}`;
    case "send_tribute":
      return "sent tribute";
    default:
      return step.action.replaceAll("_", " ");
  }
}

