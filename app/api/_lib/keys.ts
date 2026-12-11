import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { relaySecret } from "./config.ts";
import { HttpError, type Request } from "./http.ts";

const ID_SIZE = 16;
const PAYLOAD_SIZE = ID_SIZE * 2;
const TAG_SIZE = 16;
const SEAT_DOMAIN = Buffer.from("seat");

export function encodeMatchId(bytes: Uint8Array): string {
  return bs58.encode(bytes);
}

export function decodeMatchId(text: string): Buffer {
  if (!/^[1-9A-HJ-NP-Za-km-z]{16,22}$/.test(text)) {
    throw new HttpError(404, "Unknown match ID. Call GET /api/matches.");
  }
  const bytes = Buffer.from(bs58.decode(text));
  if (bytes.length !== ID_SIZE) throw new HttpError(404, "Unknown match ID. Call GET /api/matches.");
  return bytes;
}

export const newMatchId = () => randomBytes(ID_SIZE);

function hmac(secret: Buffer, bytes: Buffer, domain?: Buffer): Buffer {
  const signer = createHmac("sha256", secret);
  if (domain) signer.update(domain);
  return signer.update(bytes).digest();
}

function seatFromPayload(secret: Buffer, payload: Buffer) {
  return {
    matchId: payload.subarray(0, ID_SIZE),
    authority: Keypair.fromSeed(hmac(secret, payload, SEAT_DOMAIN)),
  };
}

export function issueKey(secret: Buffer, matchId: Buffer, nonce = randomBytes(ID_SIZE)) {
  if (matchId.length !== ID_SIZE || nonce.length !== ID_SIZE) throw new RangeError("Invalid key inputs");
  const payload = Buffer.concat([matchId, nonce]);
  const tag = hmac(secret, payload).subarray(0, TAG_SIZE);
  return { apiKey: Buffer.concat([payload, tag]).toString("base64url"), ...seatFromPayload(secret, payload) };
}

export function verifyKey(secret: Buffer, token: string) {
  if (!/^[A-Za-z0-9_-]{64}$/.test(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  const payload = bytes.subarray(0, PAYLOAD_SIZE);
  const tag = hmac(secret, payload).subarray(0, TAG_SIZE);
  if (!timingSafeEqual(tag, bytes.subarray(PAYLOAD_SIZE))) return null;
  return seatFromPayload(secret, payload);
}

export function authenticate(req: Request) {
  const match = /^Bearer ([A-Za-z0-9_-]{64})$/i.exec(req.headers.authorization ?? "");
  const seat = match && verifyKey(relaySecret(), match[1]);
  if (!seat) throw new HttpError(401, "Invalid bearer key. Call this route with the apiKey issued for your seat.");
  return seat;
}
