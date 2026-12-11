import type { Params } from "./http.ts";

/** One entry of `counsel.plan` in the agent view: an action the advisers recommend, with exact parameters. */
export type Step = {
  action: string;
  params: Params;
  because: string | null;
  grave: boolean;
};

/** Orders and Council actions: what the advisers may spend on an agent's behalf when it ends its turn early. */
const ROUTINE = new Set([
  "move",
  "recruit",
  "build",
  "found_city",
  "upgrade_city",
  "research",
  "advance_age",
]);

function toStep(entry: unknown): Step | null {
  if (!entry || typeof entry !== "object") return null;
  const { action, params, because, grave } = entry as Record<string, unknown>;
  if (typeof action !== "string" || !action) return null;
  const given =
    params && typeof params === "object" && !Array.isArray(params)
      ? (params as Params)
      : {};
  return {
    action,
    params: { ...given },
    because: typeof because === "string" ? because : null,
    grave: grave === true,
  };
}

/** The advisers' plan from an agent view, in order. Anything malformed is left out. */
export function counselPlan(view: Record<string, unknown>): Step[] {
  const plan = (view.counsel as { plan?: unknown } | null | undefined)?.plan;
  if (!Array.isArray(plan)) return [];
  return plan.map(toStep).filter((step): step is Step => step !== null);
}

/** Steps `follow_counsel` may carry out: war is the agent's own decision, so those entries are passed over. */
export function delegable(plan: Step[]): Step[] {
  return plan.filter((step) => !step.grave && step.action !== "declare_war");
}

/**
 * The first Order or Council step in the plan the advisers would spend. Diplomacy ahead of it is passed over: that
 * stays with the agent.
 */
export function nextRoutine(plan: Step[]): Step | null {
  return plan.find((step) => !step.grave && ROUTINE.has(step.action)) ?? null;
}

/** The request body that carries a step out, with the advisers' reason as its `why`. */
export function stepBody(step: Step): Params {
  return step.because
    ? { ...step.params, why: step.because }
    : { ...step.params };
}

/** `hold` on `end_turn`: true keeps unspent Orders unspent instead of handing them to the advisers. */
export function holdsOrders(value: unknown): boolean {
  return affirmed(value);
}

/** `strict` on an action: true keeps a rules refusal as a plain refusal, with no adviser step. */
export function strictRefusal(value: unknown): boolean {
  return affirmed(value);
}

function affirmed(value: unknown): boolean {
  if (value === true) return true;
  return (
    typeof value === "string" &&
    ["true", "yes", "1"].includes(value.trim().toLowerCase())
  );
}

/** What the response reports back, so the agent can say what was done in its name. */
export function report(steps: Step[]) {
  return steps.map(({ action, params, because }) => ({
    action,
    params,
    because,
  }));
}
