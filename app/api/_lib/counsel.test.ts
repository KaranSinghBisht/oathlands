import assert from "node:assert/strict";
import { test } from "node:test";
import {
  counselPlan,
  decisionCount,
  delegable,
  holdsOrders,
  report,
  routineSteps,
  stepBody,
  strictRefusal,
} from "./counsel.ts";
import { adviserSteps, counselSteps, phrase, phrases } from "./fallback.ts";
import { actionParams } from "./input.ts";

const view = {
  counsel: {
    plan: [
      {
        action: "declare_war",
        params: { realm: "Ashkar" },
        because: "they are weak",
        grave: true,
      },
      {
        action: "build",
        params: { tile: "M2", what: "farm" },
        because: "more grain",
      },
      {
        action: "propose_treaty",
        params: { realm: "Vesperine", kind: "truce", rounds: "5" },
        because: "quiet border",
      },
      {
        action: "end_turn",
        params: { round: "4" },
        because: "nothing useful is left this round",
      },
      "nonsense",
      { params: {} },
    ],
  },
};

test("the advisers' plan is read in order and malformed entries are dropped", () => {
  const plan = counselPlan(view);
  assert.deepEqual(
    plan.map((step) => step.action),
    ["declare_war", "build", "propose_treaty", "end_turn"],
  );
  assert.equal(plan[0].grave, true);
  assert.equal(plan[1].grave, false);
  assert.deepEqual(counselPlan({}), []);
  assert.deepEqual(counselPlan({ counsel: { plan: "none" } }), []);
});

test("follow_counsel never takes a war, a treaty or tribute, even from a plan that lists one", () => {
  assert.deepEqual(
    delegable(counselPlan(view)).map((step) => step.action),
    ["build", "end_turn"],
  );
  const tribute = { action: "send_tribute", params: { realm: "Ashkar", resource: "gold", amount: "2" } };
  const answer = { action: "answer_treaty", params: { realm: "Ashkar", answer: "refuse" } };
  assert.deepEqual(delegable(counselPlan({ counsel: { plan: [tribute, answer] } })), []);
});

test("the advisers' decisions are counted from counsel.decisions, and none when it is missing", () => {
  assert.equal(decisionCount({ counsel: { plan: [], decisions: [{ action: "declare_war" }, { action: "send_tribute" }] } }), 2);
  assert.equal(decisionCount({ counsel: { plan: [] } }), 0);
  assert.equal(decisionCount({ counsel: null }), 0);
});

test("the Orders and Council steps are what end_turn spends; diplomacy and war are passed over", () => {
  const plan = counselPlan(view);
  assert.deepEqual(routineSteps(plan).map(step => step.action), ["build"]);
  assert.deepEqual(routineSteps(plan.slice(2)), []);
  assert.deepEqual(routineSteps(plan.slice(3)), []);
  assert.deepEqual(routineSteps([]), []);
});

test("a step becomes a request body with the advisers' reason as its why", () => {
  const [, build] = counselPlan(view);
  assert.deepEqual(stepBody(build), {
    tile: "M2",
    what: "farm",
    why: "more grain",
  });
  assert.deepEqual(
    stepBody({
      action: "advance_age",
      params: {},
      because: null,
      grave: false,
    }),
    {},
  );
  assert.deepEqual(report([build]), [
    {
      action: "build",
      params: { tile: "M2", what: "farm" },
      because: "more grain",
    },
  ]);
});

test("hold keeps idle Orders unspent, and is not passed to the rules as a parameter", () => {
  assert.equal(holdsOrders("true"), true);
  assert.equal(holdsOrders(" YES "), true);
  assert.equal(holdsOrders(true), true);
  assert.equal(holdsOrders("{{hold}}"), false);
  assert.equal(holdsOrders(undefined), false);
  assert.equal(holdsOrders("false"), false);
  assert.deepEqual({ ...actionParams({ round: "3", hold: "true" }) }, {});
});

test("strict keeps a refusal plain, and is not passed to the rules as a parameter", () => {
  assert.equal(strictRefusal("true"), true);
  assert.equal(strictRefusal(" YES "), true);
  assert.equal(strictRefusal(true), true);
  assert.equal(strictRefusal("1"), true);
  assert.equal(strictRefusal("{{strict}}"), false);
  assert.equal(strictRefusal(undefined), false);
  assert.equal(strictRefusal("false"), false);
  assert.deepEqual(
    { ...actionParams({ track: "coin", strict: true, hold: "true" }) },
    { track: "coin" },
  );
});

test("army and city numbers are accepted with the labels agents put on them", () => {
  assert.deepEqual(
    { ...actionParams({ army: "army:0", to: "H1", share: "all" }) },
    { army: "0", to: "H1", share: "all" },
  );
  assert.deepEqual(
    { ...actionParams({ city: "City #2", unit: "spears", count: 3 }) },
    { city: "2", unit: "spears", count: "3" },
  );
  assert.deepEqual({ ...actionParams({ army: 4 }) }, { army: "4" });
  assert.deepEqual(
    { ...actionParams({ city: "Hearthstead" }) },
    { city: "Hearthstead" },
  );
});

test("even a war entry with its grave flag missing cannot be delegated", () => {
  assert.deepEqual(delegable([{ action: "declare_war", params: {}, because: null, grave: false }]), []);
});

test("the advisers' own steps after a refusal are Orders and Council actions only, never diplomacy", () => {
  const treaty = view.counsel.plan[2];
  const build = view.counsel.plan[1];
  const answer = { action: "answer_treaty", params: { realm: "Ashkar", answer: "accept" }, because: "peace" };
  const research = { action: "research", params: { track: "coin" }, because: "markets" };
  const steps = adviserSteps({ counsel: { plan: [treaty, answer, build, research, view.counsel.plan[0]] } });
  assert.deepEqual(steps.map(step => step.action), ["build", "research"]);
  assert.deepEqual(adviserSteps({ counsel: { plan: [treaty, answer] } }), []);
});

test("follow_counsel takes plan steps only: no diplomacy, war, wait or the turn ending before the rest", () => {
  const steps = counselSteps(view);
  assert.deepEqual(steps.map(step => step.action), ["build"]);
});

test("adviser steps read aloud with the right article and as one clause", () => {
  const step = (action: string, params: Record<string, string> = {}) => ({ action, params, because: null, grave: false });
  assert.equal(phrase(step("build", { what: "academy" })), "built an academy");
  assert.equal(phrase(step("build", { what: "lumber_camp" })), "built a lumber camp");
  assert.equal(phrases([step("build", { what: "farm" }), step("research", { track: "coin" }), step("end_turn")]),
    "built a farm, researched coin and ended your turn");
  assert.equal(phrases([step("end_turn")]), "ended your turn");
});
