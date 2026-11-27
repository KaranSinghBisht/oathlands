import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { feePayer } from "./config.ts";
import { HttpError, type Request } from "./http.ts";
import { rpc } from "./rpc.ts";

const HOUR = 60 * 60 * 1_000;
const PER_IP = 3;
const GLOBAL = 12;
let recent: { time: number; ip: string }[] = [];

export async function checkDemoLimits(req: Request, deadline: number) {
  const forwarded = process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : undefined;
  const ip = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.socket.remoteAddress) ?? "unknown";
  const now = Date.now();
  recent = recent.filter(entry => now - entry.time < HOUR);
  if (recent.length >= GLOBAL || recent.filter(entry => entry.ip === ip).length >= PER_IP) {
    throw new HttpError(429, "The hourly demo limit has been reached. Try again later.");
  }

  const attempt = { time: now, ip };
  recent.push(attempt);
  try {
    const balance = await rpc(deadline, conn => conn.getBalance(feePayer().publicKey));
    if (balance < LAMPORTS_PER_SOL) throw new HttpError(503, "The demo wallet is below 1 SOL.");
  } catch (error) {
    recent = recent.filter(entry => entry !== attempt);
    throw error;
  }
}
