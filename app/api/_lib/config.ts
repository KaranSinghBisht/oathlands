import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";

let secret: Buffer | undefined;
let payer: Keypair | undefined;
let program: PublicKey | undefined;

export function relaySecret(): Buffer {
  if (secret) return secret;
  const hex = process.env.RELAY_SECRET;
  if (!hex || !/^(?:[\da-f]{2}){16,}$/i.test(hex)) {
    throw new Error("Invalid relay secret configuration");
  }
  return secret = Buffer.from(hex, "hex");
}

export function feePayer(): Keypair {
  if (payer) return payer;
  let source = process.env.RELAY_FEE_PAYER;
  const path = process.env.RELAY_FEE_PAYER_KEYPAIR;
  if (!source && path) source = readFileSync(path, "utf8");
  const bytes: unknown = source ? JSON.parse(source) : null;
  if (!Array.isArray(bytes) || bytes.length !== 64 ||
      !bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error("Invalid fee payer configuration");
  }
  return payer = Keypair.fromSecretKey(Uint8Array.from(bytes));
}

export function programId(): PublicKey {
  if (program) return program;
  if (!process.env.PROGRAM_ID) throw new Error("Missing program ID configuration");
  return program = new PublicKey(process.env.PROGRAM_ID);
}

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
}
