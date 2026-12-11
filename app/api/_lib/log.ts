// Operational log lines for the host's function logs: one JSON object per line, never a key or a secret.

export type Refusal = {
  matchId: string;
  seat: number;
  action: string;
  round: number;
  refusal: string;
  /** What the advisers did after the refusal, when they acted. Absent on a plain refusal. */
  instead?: string;
};

type Sink = (line: string) => void;
let sink: Sink = (line) => void process.stdout.write(line + "\n");

/** Replaces where lines go, for tests. Returns the previous sink. */
export function setLogSink(next: Sink): Sink {
  const previous = sink;
  sink = next;
  return previous;
}

/** A refused agent action: enough to see from the logs which actions a run kept repeating, and why. */
export function logRefusal(entry: Refusal) {
  const line: Record<string, unknown> = {
    service: "oathlands-relay",
    event: "action-refused",
    matchId: entry.matchId,
    seat: entry.seat,
    action: entry.action.slice(0, 32),
    round: entry.round,
    refusal: entry.refusal.slice(0, 300),
  };
  if (entry.instead) line.instead = entry.instead.slice(0, 160);
  sink(JSON.stringify(line));
}
