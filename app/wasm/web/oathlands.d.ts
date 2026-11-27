/* tslint:disable */
/* eslint-disable */

/**
 * The state after one replayed step, and the sequence number of the event the program published for it.
 */
export class ReplayStep {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly seq: number;
    readonly state: Uint8Array;
}

export function agentView(state: Uint8Array | number[], seat: number, now: bigint, match_id: string): string;

export function botTurn(state: Uint8Array | number[], seat: number, now: bigint): string;

export function canStart(state: Uint8Array | number[], now: bigint): boolean;

export function checkOrder(state: Uint8Array | number[], seat: number, order_json: string, now: bigint): string;

export function eventSeq(state: Uint8Array | number[]): number;

/**
 * The engine sentence a join would be refused with, or "" when a fresh caller with this callsign could still join.
 */
export function joinError(state: Uint8Array | number[], callsign: string, now: bigint): string;

/**
 * Whether the relay should start this lobby now (`sim::LOBBY_WAIT`).
 */
export function lobbyReady(state: Uint8Array | number[], now: bigint): boolean;

/**
 * An `oath1:` memo to `{"nonce": n, "steps": [...]}`, or `{"error": "…"}`.
 */
export function memoDecode(memo: string): string;

/**
 * `{"nonce": n, "steps": [...]}` to an `oath1:` memo; throws on a step the log cannot describe.
 */
export function memoEncode(steps_json: string): string;

/**
 * The rules version a memo's create step records (1 for logs from before versions were recorded), or 0 when the
 * memo does not create a match.
 */
export function memoRulesVersion(memo: string): number;

export function moveCounter(state: Uint8Array | number[], seat: number): number;

/**
 * The sentence a replay shows for a log recorded under rules version `rules`.
 */
export function outdatedRules(rules: number): string;

export function parseAction(state: Uint8Array | number[], seat: number, action: string, params_json: string): string;

export function pendingBots(state: Uint8Array | number[]): Uint8Array;

export function phase(state: Uint8Array | number[]): number;

/**
 * A named sentence when picking this realm would be refused ("" when it is free).
 */
export function pickRealmError(state: Uint8Array | number[], seat: number, realm: number): string;

/**
 * Applies every step of a memo, all or none, as the transaction did.
 */
export function replayApply(state: Uint8Array | number[], memo: string, now: bigint, seed: Uint8Array | number[]): Uint8Array;

/**
 * Applies step `index` of a memo. `state` is empty before the match exists; `seed` is empty or 32 bytes.
 */
export function replayStep(state: Uint8Array | number[], memo: string, index: number, now: bigint, seed: Uint8Array | number[]): ReplayStep;

export function roundReady(state: Uint8Array | number[], now: bigint): boolean;

/**
 * The rules version of this build (`engine::RULES_VERSION`). A replay log recorded under another version is refused.
 */
export function rulesVersion(): number;

export function seatOf(state: Uint8Array | number[], authority: Uint8Array | number[]): number;

/**
 * The seat this key may sign orders for directly, or -1 (an abdicated seat answers only to the steward).
 */
export function signerSeat(state: Uint8Array | number[], authority: Uint8Array | number[]): number;

export function simAdvance(state: Uint8Array | number[], now: bigint): Uint8Array;

export function simApply(state: Uint8Array | number[], seat: number, order_json: string, now: bigint): Uint8Array;

export function simJoin(state: Uint8Array | number[], authority: Uint8Array | number[], callsign: string, now: bigint): Uint8Array;

export function simNew(config_json: string, creator: Uint8Array | number[], now: bigint): Uint8Array;

export function simPickRealm(state: Uint8Array | number[], seat: number, realm: number): Uint8Array;

export function simStart(state: Uint8Array | number[], seed: Uint8Array | number[], now: bigint): Uint8Array;

export function worldView(state: Uint8Array | number[], now: bigint, match_id: string, program_id: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_replaystep_free: (a: number, b: number) => void;
    readonly agentView: (a: number, b: number, c: number, d: bigint, e: number, f: number) => [number, number];
    readonly botTurn: (a: number, b: number, c: number, d: bigint) => [number, number];
    readonly canStart: (a: number, b: number, c: bigint) => number;
    readonly checkOrder: (a: number, b: number, c: number, d: number, e: number, f: bigint) => [number, number];
    readonly eventSeq: (a: number, b: number) => number;
    readonly joinError: (a: number, b: number, c: number, d: number, e: bigint) => [number, number];
    readonly lobbyReady: (a: number, b: number, c: bigint) => number;
    readonly memoDecode: (a: number, b: number) => [number, number];
    readonly memoEncode: (a: number, b: number) => [number, number, number, number];
    readonly memoRulesVersion: (a: number, b: number) => number;
    readonly moveCounter: (a: number, b: number, c: number) => number;
    readonly outdatedRules: (a: number) => [number, number];
    readonly parseAction: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly pendingBots: (a: number, b: number) => [number, number];
    readonly phase: (a: number, b: number) => number;
    readonly pickRealmError: (a: number, b: number, c: number, d: number) => [number, number];
    readonly replayApply: (a: number, b: number, c: number, d: number, e: bigint, f: number, g: number) => [number, number, number, number];
    readonly replayStep: (a: number, b: number, c: number, d: number, e: number, f: bigint, g: number, h: number) => [number, number, number];
    readonly replaystep_seq: (a: number) => number;
    readonly replaystep_state: (a: number) => [number, number];
    readonly roundReady: (a: number, b: number, c: bigint) => number;
    readonly rulesVersion: () => number;
    readonly seatOf: (a: number, b: number, c: number, d: number) => number;
    readonly signerSeat: (a: number, b: number, c: number, d: number) => number;
    readonly simAdvance: (a: number, b: number, c: bigint) => [number, number, number, number];
    readonly simApply: (a: number, b: number, c: number, d: number, e: number, f: bigint) => [number, number, number, number];
    readonly simJoin: (a: number, b: number, c: number, d: number, e: number, f: number, g: bigint) => [number, number, number, number];
    readonly simNew: (a: number, b: number, c: number, d: number, e: bigint) => [number, number, number, number];
    readonly simPickRealm: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly simStart: (a: number, b: number, c: number, d: number, e: bigint) => [number, number, number, number];
    readonly worldView: (a: number, b: number, c: bigint, d: number, e: number, f: number, g: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
