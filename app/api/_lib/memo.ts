import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { reportError } from "./http.ts";
import type { Lobby } from "./input.ts";
import { revisionMemo, type Order } from "./program.ts";

// Memo v1 costs about 400 compute units at any length; Memo v2 costs about 355 per byte.
const memoV1 = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");

type Empty = Record<string, never>;
export type LogStep =
  | { create: { cfg: Lobby; creator: string; rulesVersion: number } }
  | { join: { authority: string; callsign: string } }
  | { pick: { seat: number; realm: number } }
  | { start: Empty }
  | { generate: { maxSteps: number; seed: string } }
  | { order: { seat: number; steward: boolean; order: Order; why: string | null; whyDropped: boolean } }
  | { advance: Empty };

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

export const step = {
  /** Records the rules this relay's engine plays, so a replay under later rules can say it cannot rebuild the match. */
  create: (cfg: Lobby, creator: PublicKey): LogStep =>
    ({ create: { cfg, creator: hex(creator.toBytes()), rulesVersion: wasm.rulesVersion() } }),
  join: (authority: PublicKey, callsign: string): LogStep => ({ join: { authority: hex(authority.toBytes()), callsign } }),
  pick: (seat: number, realm: number): LogStep => ({ pick: { seat, realm } }),
  start: (): LogStep => ({ start: {} }),
  generate: (maxSteps: number, seed: Uint8Array): LogStep => ({ generate: { maxSteps, seed: hex(seed) } }),
  order: (seat: number, steward: boolean, order: Order, why: string | null, whyDropped = false): LogStep =>
    ({ order: { seat, steward, order, why, whyDropped } }),
  advance: (): LogStep => ({ advance: {} }),
};

export function memoText(nonce: number, steps: LogStep[]): string {
  return wasm.memoEncode(JSON.stringify({ nonce: nonce >>> 0, steps }));
}

/**
 * The replay log entry for a transaction: one memo describing its program instructions in order. The nonce also
 * keeps otherwise identical transactions apart when they share a cached blockhash. A memo the log cannot encode
 * falls back to the plain revision memo, so the order itself still goes through.
 */
export function logMemo(purpose: string, nonce: number, steps: LogStep[]): TransactionInstruction {
  try {
    return new TransactionInstruction({ programId: memoV1, keys: [], data: Buffer.from(memoText(nonce, steps)) });
  } catch (error) {
    reportError("replay-memo", error);
    return revisionMemo(purpose, nonce);
  }
}
