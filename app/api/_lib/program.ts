import { BorshCoder, EventParser, type Idl } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import { feePayer, programId } from "./config.ts";
import { encodeMatchId } from "./keys.ts";
import { type Lobby } from "./input.ts";
import { rpc } from "./rpc.ts";

const coder = new BorshCoder(idl as Idl);
const discriminator = Buffer.from(idl.accounts[0].discriminator);
const matchType = idl.types.find(type => type.name === "MatchAccount");
const engineLength = matchType?.type.fields?.[0].type;
if (typeof engineLength !== "object" || !engineLength.array) throw new Error("Missing match account layout");
export const ACCOUNT_SIZE = discriminator.length + Number(engineLength.array[1]);
const memoId = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export const Phase = { Lobby: 0, Generating: 1, Playing: 2, Finished: 3 } as const;
const phaseNames = ["lobby", "generating", "playing", "finished"];
export const HEADER_SIZE = 200;

export type Match = { id: Buffer; text: string; address: PublicKey };
export type Snapshot = { state: Buffer; slot: number };
export type Order = Record<string, Record<string, number | boolean>>;

export function matchAddress(id: Buffer): Match {
  const [address] = PublicKey.findProgramAddressSync([Buffer.from("match"), id], programId());
  return { id, text: encodeMatchId(id), address };
}

export function matchHeader(state: Buffer) {
  // Offsets within the repr(C) Header in crates/engine/src/state.rs.
  return {
    creator: state.subarray(48, 80),
    eventSeq: state.readUInt32LE(80),
    cursor: state.readUInt16LE(84),
    phase: phaseNames[state[184]],
    seats: state[187],
    roundsTotal: state[193],
    round: state[194],
  };
}

export function matchSeed(state: Buffer) {
  return state.subarray(16, 48);
}

export function validAccount(data: Buffer, expectedSize = ACCOUNT_SIZE) {
  return data.length === expectedSize && data.subarray(0, 8).equals(discriminator) && data[8 + 183] === 1;
}

export async function readMatch(match: Match, deadline: number, minContextSlot?: number): Promise<Snapshot | null> {
  const { context, value } = await rpc(deadline, conn => conn.getAccountInfoAndContext(match.address, {
    commitment: "confirmed", minContextSlot,
  }));
  if (!value || !value.owner.equals(programId()) || !validAccount(value.data)) return null;
  return { state: value.data.subarray(8), slot: context.slot };
}

function instruction(match: Match, name: string, args: object = {}, signer?: PublicKey) {
  const layout = idl.instructions.find(instruction => instruction.name === name);
  if (!layout) throw new Error("Unknown instruction");
  const accounts: Record<string, PublicKey | undefined> = {
    match_account: match.address, authority: signer, payer: signer, system_program: SystemProgram.programId,
  };
  const keys = layout.accounts.map(account => {
    const pubkey = accounts[account.name];
    if (!pubkey) throw new Error("Missing instruction account");
    return {
      pubkey, isSigner: "signer" in account && account.signer === true,
      isWritable: "writable" in account && account.writable === true,
    };
  });
  return new TransactionInstruction({
    programId: programId(), keys, data: coder.instruction.encode(name, { match_id: [...match.id], ...args }),
  });
}

function toWireOrder(order: Order) {
  const [name, fields] = Object.entries(order)[0];
  const variant = name[0].toUpperCase() + name.slice(1);
  if (!("realmSeat" in fields)) return { [variant]: fields };
  const { realmSeat, ...rest } = fields;
  return { [variant]: { ...rest, realm_seat: realmSeat } };
}

export const ix = {
  create: (m: Match, cfg: Lobby) => instruction(m, "create_match", { cfg }, feePayer().publicKey),
  join: (m: Match, signer: PublicKey, callsign: string) => instruction(m, "join_match", { callsign }, signer),
  pick: (m: Match, signer: PublicKey, realm: number) => instruction(m, "pick_realm", { realm }, signer),
  start: (m: Match) => instruction(m, "start_match"),
  generate: (m: Match, max_steps: number) => instruction(m, "generate_map", { max_steps }),
  advance: (m: Match) => instruction(m, "advance_round"),
  order: (m: Match, signer: PublicKey, order: Order, why: string | null, expected: number, steward: number | null) =>
    instruction(m, "order", { order: toWireOrder(order), why, expected_move: expected, steward_seat: steward }, signer),
};

export function revisionMemo(purpose: string, revision: number) {
  // A cached blockhash otherwise deduplicates identical instructions across different steps.
  return new TransactionInstruction({ programId: memoId, keys: [], data: Buffer.from(`${purpose}:${revision}`) });
}

export type ChainEvent = { match_id: number[]; seq: number; why: string | null };

export function decodeEvents(logs: string[]): ChainEvent[] {
  const parser = new EventParser(programId(), coder);
  return [...parser.parseLogs(logs)].filter(event => event.name === "MatchEvent").map(event => event.data as ChainEvent);
}

export const STALE_MOVE = "That move number is stale. Call GET /api/state and choose a fresh action.";

export function programCode(name: string) {
  return idl.errors.find(error => error.name === name)?.code;
}

export function codeSentence(code: string): string | undefined {
  if (code === "StaleMove") return STALE_MOVE;
  if (code === "SeatSignerRequired") return "This key no longer controls this seat.";
  return undefined;
}
