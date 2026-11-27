import { type PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";
import { programId } from "./config.ts";
import { reportError } from "./http.ts";
import { ACCOUNT_SIZE, HEADER_SIZE, matchAddress, matchHeader, validAccount, type Match } from "./program.ts";
import { rpc } from "./rpc.ts";

type Summary = { matchId: string; phase: string; round: number; roundsTotal: number; seats: number };
const known = new Map<string, string>();
let listing: { expires: number; value: Promise<Summary[]> } | undefined;

export function rememberMatch(match: Match) {
  const address = match.address.toBase58();
  known.delete(address);
  known.set(address, match.text);
  if (known.size > 512) known.delete(known.keys().next().value!);
}

function findMatch(address: string, tx: VersionedTransactionResponse) {
  const message = tx.transaction.message;
  for (const instruction of message.compiledInstructions) {
    if (instruction.data.length < 24 ||
        !message.staticAccountKeys[instruction.programIdIndex]?.equals(programId())) continue;
    const match = matchAddress(Buffer.from(instruction.data.subarray(8, 24)));
    if (match.address.toBase58() === address) return rememberMatch(match);
  }
}

type Header = { pubkey: PublicKey; address: string; header: Buffer };
let headerCache: { expires: number; fetchedAt: number; value: Promise<Header[]> } | undefined;
const OPEN_WINDOW_SECONDS = 2 * 60 * 60;

/** Every match account's header, newest activity first; one RPC call shared for 15 s. */
function headers(deadline: number) {
  if (headerCache && headerCache.expires > Date.now()) return headerCache;
  const value = rpc(deadline, conn => conn.getProgramAccounts(programId(), {
    commitment: "confirmed", dataSlice: { offset: 0, length: 8 + HEADER_SIZE },
    filters: [{ dataSize: ACCOUNT_SIZE }],
  })).then(accounts => accounts.filter(({ account }) => validAccount(account.data, HEADER_SIZE + 8))
    .map(({ pubkey, account }) => ({ pubkey, address: pubkey.toBase58(), header: account.data.subarray(8) }))
    .sort((a, b) => Number(touched(b.header) - touched(a.header))));
  const entry = { expires: Date.now() + 15_000, fetchedAt: Date.now(), value };
  headerCache = entry;
  value.catch(() => { if (headerCache === entry) headerCache = undefined; });
  return entry;
}

/**
 * Matches still in play (lobby, map generation or rounds) that moved in the last two hours, and when the listing
 * was read (it is shared for 15 s).
 */
export async function openMatchCount(deadline: number): Promise<{ open: number; fetchedAt: number }> {
  const now = BigInt(Math.floor(Date.now() / 1_000));
  const { value, fetchedAt } = headers(deadline);
  const open = (await value).filter(({ header }) => matchHeader(header).phase !== "finished" &&
    now - touched(header) < BigInt(OPEN_WINDOW_SECONDS)).length;
  return { open, fetchedAt };
}

async function list(deadline: number): Promise<Summary[]> {
  const recent = (await headers(deadline).value).slice(0, 16);
  const unknown = recent.filter(row => !known.has(row.address)).slice(0, 6);
  if (unknown.length) {
    const signatures = await Promise.all(unknown.map(async row => {
      const history = await rpc(deadline, conn => conn.getSignaturesForAddress(row.pubkey, { limit: 3 }));
      return { address: row.address, signature: history.find(entry => !entry.err)?.signature };
    }));
    const found = signatures.filter((row): row is { address: string; signature: string } => !!row.signature);
    if (found.length) {
      const txs = await rpc(deadline, conn => conn.getTransactions(found.map(row => row.signature), {
        commitment: "confirmed", maxSupportedTransactionVersion: 0,
      }));
      const addresses = new Map(found.map(row => [row.signature, row.address]));
      for (const tx of txs) {
        if (!tx) continue;
        const address = addresses.get(tx.transaction.signatures[0]);
        if (address) findMatch(address, tx);
      }
    }
  }
  return recent.flatMap(({ address, header }) => {
    const matchId = known.get(address);
    if (!matchId) return [];
    const { phase, round, roundsTotal, seats } = matchHeader(header);
    return [{ matchId, phase, round, roundsTotal, seats }];
  });
}

function touched(header: Buffer) {
  const round = header.readBigInt64LE(0);
  const join = header.readBigInt64LE(8);
  return round > join ? round : join;
}

export function recentMatches(deadline: number) {
  if (listing && listing.expires > Date.now()) return listing.value;
  const value = list(Math.min(deadline, Date.now() + 3_000)).catch(error => {
    reportError("match-list", error);
    return [];
  });
  listing = { expires: Date.now() + 15_000, value };
  return value;
}
