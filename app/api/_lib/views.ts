import * as wasm from "../../wasm/node/oathlands.js";
import { programId } from "./config.ts";
import { crank } from "./crank.ts";
import { HttpError } from "./http.ts";
import { rememberMatch } from "./matches.ts";
import {
  readMatch,
  type Match,
  type Snapshot,
} from "./program.ts";
import { secondsNow } from "./rpc.ts";
import { PayerFailure } from "./solana.ts";

import { annotate, type World } from "./annotations.ts";

const lastConfirmed = new Map<
  string,
  { snapshot: Snapshot; checked: number }
>();
function remember<T>(
  cache: Map<string, T>,
  key: string,
  value: T,
  limit: number,
) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
  return value;
}

function fitWorld(view: World) {
  let size = Buffer.byteLength(JSON.stringify(view));
  if (size < 64_000) return view;
  const oldest = [...view.events].sort((a, b) => a.seq - b.seq);
  for (const event of oldest) {
    const before = Buffer.byteLength(JSON.stringify(event));
    event.why = null;
    event.signature = null;
    size -= before - Buffer.byteLength(JSON.stringify(event));
    if (size < 64_000) return view;
  }
  const removed = new Set<number>();
  for (const event of oldest) {
    removed.add(event.seq);
    size -= Buffer.byteLength(JSON.stringify(event)) + 1;
    if (size < 64_000) break;
  }
  view.events = view.events.filter((event) => !removed.has(event.seq));
  return view;
}

async function spectatorSnapshot(match: Match, deadline: number) {
  const cached = lastConfirmed.get(match.text);
  if (cached && Date.now() - cached.checked < 750)
    return { ...cached, live: true };
  try {
    const snapshot = await readMatch(
      match,
      Math.min(deadline, Date.now() + 1_600),
      cached?.snapshot.slot,
    );
    return { snapshot, live: true, checked: Date.now() };
  } catch (error) {
    if (cached && Date.now() - cached.checked < 30_000)
      return { ...cached, live: false };
    throw error;
  }
}

export async function worldView(match: Match, deadline: number) {
  const { snapshot, live, checked } = await spectatorSnapshot(match, deadline);
  if (!snapshot) {
    lastConfirmed.delete(match.text);
    throw new HttpError(404, "This match could not be found.");
  }
  rememberMatch(match);
  // Spectators cannot fund the fee payer; the agents' replies say to wait, and the page shows the last board.
  const current = live
    ? await crank(match, snapshot, Math.min(deadline, Date.now() + 2_950)).catch((error: unknown) => {
      if (error instanceof PayerFailure) return snapshot;
      throw error;
    })
    : snapshot;
  const confirmedAt = live && current.slot > snapshot.slot ? Date.now() : checked;
  if (live) {
    remember(lastConfirmed, match.text, { snapshot: current, checked: confirmedAt }, 120);
  }
  const view = JSON.parse(
    wasm.worldView(
      current.state,
      secondsNow(),
      match.text,
      programId().toBase58(),
    ),
  ) as World;
  await annotate(view, match, current, live ? deadline : Date.now());
  // During an RPC outage the last board is served for up to 30 s; its age lets the page say it is not live.
  view.snapshotAgeMs = Math.max(0, Date.now() - confirmedAt);
  return fitWorld(view);
}
