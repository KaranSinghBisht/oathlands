import { counselPlan, delegable, routineSteps, type Step } from "./counsel.ts";

/**
 * The steps the advisers try after a second refusal in a row, in plan order: Orders and the Council action only.
 * Diplomacy and grave decisions stay with the agent, so an unrelated mistake can never swear or break an oath.
 */
export function adviserSteps(view: Record<string, unknown>): Step[] {
  return routineSteps(counselPlan(view));
}

/** What `follow_counsel` may carry out on an open turn, in plan order, with the turn ending kept for last. */
export function counselSteps(view: Record<string, unknown>): Step[] {
  return delegable(counselPlan(view)).filter(step => step.action !== "wait" && step.action !== "end_turn");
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

/** "a" or "an" before a building name, as an agent reads it aloud. */
function article(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

/** A short clause an agent can read aloud. The structured step is `carriedOut`. */
export function phrase(step: Step): string {
  const params = step.params;
  const what = String(params.what ?? "").replaceAll("_", " ");
  switch (step.action) {
    case "end_turn":
      return params.round ? `ended your turn for round ${params.round}` : "ended your turn";
    case "wait":
      return "waited for the next round";
    case "research":
      return `researched ${params.track}`;
    case "advance_age":
      return "advanced the age";
    case "move":
      return `moved an army to ${params.to}`;
    case "build":
      return `built ${article(what)}`;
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

/** Several steps as one clause: "built a farm, researched coin and ended your turn". */
export function phrases(steps: Step[]): string {
  const parts = steps.map(phrase);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
