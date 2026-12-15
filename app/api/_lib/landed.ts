import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { programId } from "./config.ts";
import { encodeMatchId } from "./keys.ts";

/** A transaction this instance saw confirmed: enough for the spectator view to attribute its events at once. */
export type Landing = { match: string; signature: string; slot: number; memo: string | null };

const memoV1 = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");
const listeners = new Set<(landing: Landing) => void>();

export function onLanded(listener: (landing: Landing) => void) {
  listeners.add(listener);
}

/** Called once a transaction is confirmed; finds its match and replay memo among the instructions. */
export function noteLanded(instructions: TransactionInstruction[], signature: string, slot: number) {
  const program = instructions.find(entry => entry.programId.equals(programId()));
  if (!program || program.data.length < 24 || !listeners.size) return;
  const match = encodeMatchId(program.data.subarray(8, 24));
  const memo = instructions.find(entry => entry.programId.equals(memoV1))?.data.toString("utf8") ?? null;
  for (const listener of listeners) listener({ match, signature, slot, memo });
}
