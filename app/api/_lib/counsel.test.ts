import assert from "node:assert/strict";
import { test } from "node:test";
import {
  counselPlan,
  delegable,
  holdsOrders,
  nextRoutine,
  report,
  stepBody,
  strictRefusal,
} from "./counsel.ts";
import { chooseStep } from "./fallback.ts";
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

test("follow_counsel never declares war for the agent", () => {
  assert.deepEqual(
    delegable(counselPlan(view)).map((step) => step.action),
    ["build", "propose_treaty", "end_turn"],
  );
});

test("the first Order or Council step is spent at end of turn; diplomacy and war are passed over", () => {
  const plan = counselPlan(view);
  assert.equal(nextRoutine(plan)?.action, "build");
  assert.equal(nextRoutine(plan.slice(2)), null);
  assert.equal(nextRoutine(plan.slice(3)), null);
  assert.equal(nextRoutine([]), null);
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

test("a refused diplomatic action cannot delegate a different treaty", () => {
  const treaty = view.counsel.plan[2];
  const build = view.counsel.plan[1];
  const result = chooseStep("declare_war", {}, { counsel: { plan: [treaty, build] } });
  assert.ok(typeof result === "object");
  assert.equal(result.action, "build");
  assert.equal(chooseStep("declare_war", {}, { counsel: { plan: [treaty] } }), "end");
});
