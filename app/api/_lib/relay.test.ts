import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { cleanCallsign, lobbyOptions, trimWhy } from "./input.ts";
import { decodeMatchId, encodeMatchId, issueKey, verifyKey } from "./keys.ts";
import { matchHeader, validAccount } from "./program.ts";
import { errorSentence, transactionRefusal } from "./refusals.ts";
import { computeExceeded, TxFailure } from "./solana.ts";

const secret = Buffer.alloc(32, 0x11);
const id = Buffer.alloc(16, 0x22);
const nonce = Buffer.alloc(16, 0x33);

test("seat tokens carry the expected tag and derive the same distinct Solana signer", () => {
  const issued = issueKey(secret, id, nonce);
  const payload = Buffer.concat([id, nonce]);
  const tag = createHmac("sha256", secret).update(payload).digest().subarray(0, 16);
  assert.deepEqual(Buffer.from(issued.apiKey, "base64url"), Buffer.concat([payload, tag]));
  const seed = createHmac("sha256", secret).update("seat").update(payload).digest();
  assert.ok(issued.authority.publicKey.equals(Keypair.fromSeed(seed).publicKey));
  const verified = verifyKey(secret, issued.apiKey);
  assert.deepEqual(verified?.matchId, id);
  assert.deepEqual(verified?.authority.secretKey, issued.authority.secretKey);
  assert.notEqual(issueKey(secret, id).authority.publicKey.toBase58(), issued.authority.publicKey.toBase58());
  assert.deepEqual(decodeMatchId(encodeMatchId(id)), id);
});

test("seat tokens reject modifications, a different key, and malformed encoding", () => {
  const { apiKey } = issueKey(secret, id, nonce);
  for (const index of [0, 16, 32, 47]) {
    const tampered = Buffer.from(apiKey, "base64url");
    tampered[index] ^= 1;
    assert.equal(verifyKey(secret, tampered.toString("base64url")), null);
  }
  assert.equal(verifyKey(Buffer.alloc(32, 0x99), apiKey), null);
  assert.equal(verifyKey(secret, apiKey + "="), null);
  assert.equal(verifyKey(secret, apiKey.slice(1)), null);
  assert.throws(() => decodeMatchId("not-an-id"));
});

test("lobby options apply defaults and clamp individual fields", () => {
  // A missing length is a skirmish, the manifest's default (12 rounds).
  const defaults = { mode: 0, team_size: 0, seats_total: 4, agents_required: 1, bots_fill: true, map_size: 255, rounds_total: 12 };
  assert.deepEqual(lobbyOptions({ length: "", bots: "", seats: "" }), defaults);
  assert.deepEqual(lobbyOptions({}), defaults);
  assert.deepEqual(lobbyOptions({ mode: "{{mode}}", seats: "{{seats}}", agents: " ", bots: "{{bots}}", map: "", length: "{{length}}" }),
    defaults, "every option tolerates an empty string and a left-over placeholder");
  assert.deepEqual(lobbyOptions({ mode: " Teams of 4 ", seats: "23", agents: "88", map: "large", length: "epic", bots: false }), {
    mode: 1, team_size: 4, seats_total: 8, agents_required: 8,
    bots_fill: false, map_size: 2, rounds_total: 24,
  });
  assert.equal(lobbyOptions({ seats: "-2", agents: "-5" }).seats_total, 2);
  assert.equal(lobbyOptions({ bots: "false" }).agents_required, 4);
  assert.throws(() => lobbyOptions({ seats: "2.5" }), /whole number/);
  assert.throws(() => lobbyOptions({ mode: "duel" }), /crown or teams/);
  assert.equal(cleanCallsign("  Byte-Scout  "), "  Byte-Scout  ");
  assert.equal(cleanCallsign("Byte\né Scout"), "Byteé Scout");
  assert.equal(cleanCallsign("{{callsign}}"), "Wanderer");
});

test("why strips control characters and stops at the last complete UTF-8 character", () => {
  assert.equal(trimWhy(" \x00A\u202e B\n "), "A B");
  // Over 140 bytes: cut after the last whole word that fits, "…" included in the 140.
  assert.equal(trimWhy("x".repeat(139) + "界Z"), "x".repeat(137) + "…");
  assert.equal(trimWhy("x".repeat(136) + "🦉Z"), "x".repeat(136) + "…");
  assert.equal(trimWhy("x".repeat(140)), "x".repeat(140));
  const long = trimWhy("hold the ford through winter, ".repeat(6))!;
  assert.ok(Buffer.byteLength(long) <= 140 && long.endsWith("…"), long);
  assert.match(long, /(?:hold|the|ford|through|winter)…$/);
  assert.equal(trimWhy(`${"a".repeat(131)} winter storm`), `${"a".repeat(131)}…`, "no half word");
  assert.equal(trimWhy(`${"a".repeat(130)} winter is coming`), `${"a".repeat(130)} winter…`, "a word that just fits");
  assert.equal(trimWhy("\x00\n "), null);
});

test("transaction errors expose the engine sentence and omit Anchor internals", () => {
  assert.equal(errorSentence([
    "Program log: Instruction: Order",
    "Program log: not enough timber: a mine costs 6, you have 4",
    "Program log: AnchorError thrown in programs/realms/src/errors.rs:94. Error Code: Stock. Error Number: 6058. Error Message: Stock.",
    "Program X consumed 13403 of 650000 compute units",
  ]), "not enough timber: a mine costs 6, you have 4");
  assert.match(errorSentence([
    "Program log: Instruction: Order",
    "Program log: AnchorError caused by account: match_account. Error Code: StaleMove. Error Number: 6062. Error Message: Stale.",
  ]) ?? "", /move number is stale/);
  assert.equal(errorSentence(["Program log: Instruction: Order", "Program log: internal error"]), undefined);
  assert.equal(computeExceeded(new TxFailure({}, ["Program X consumed 13403 of 650000 compute units"])), false);
  assert.equal(computeExceeded(new TxFailure({ InstructionError: [1, "ComputationalBudgetExceeded"] })), true);
});

test("the account header layout agrees with the packaged engine", () => {
  const state = Buffer.from(wasm.simNew(JSON.stringify({ seats: 6, agents: 0, length: "epic" }), secret, 0n));
  const acct = Buffer.concat([Buffer.from([235, 36, 243, 39, 81, 16, 144, 87]), state]);
  assert.equal(validAccount(acct), true);
  assert.deepEqual(matchHeader(state), { creator: secret, eventSeq: 0, cursor: 0, phase: "lobby", seats: 6, roundsTotal: 24, round: 0 });
});

test("logless rule refusals identify the current program's stale-move code", () => {
  assert.match(transactionRefusal(new TxFailure({ InstructionError: [1, { Custom: 6063 }] })) ?? "", /Call GET \/api\/state/);
  assert.equal(transactionRefusal(new TxFailure({ InstructionError: [1, { Custom: 6062 }] })), undefined);
  assert.equal(errorSentence(["Program log: not enough lore", "Program log: AnchorError in x. Error Code: Stock. Error Number: 6059."]),
    "not enough lore");
});
