/* tslint:disable */
/* eslint-disable */

export function agentView(state: Uint8Array | number[], seat: number, now: bigint, match_id: string): string;

export function botTurn(state: Uint8Array | number[], seat: number, now: bigint): string;

export function canStart(state: Uint8Array | number[], now: bigint): boolean;

export function checkOrder(state: Uint8Array | number[], seat: number, order_json: string, now: bigint): string;

export function moveCounter(state: Uint8Array | number[], seat: number): number;

export function parseAction(state: Uint8Array | number[], seat: number, action: string, params_json: string): string;

export function pendingBots(state: Uint8Array | number[]): Uint8Array;

export function phase(state: Uint8Array | number[]): number;

export function roundReady(state: Uint8Array | number[], now: bigint): boolean;

export function seatOf(state: Uint8Array | number[], authority: Uint8Array | number[]): number;

export function simAdvance(state: Uint8Array | number[], now: bigint): Uint8Array;

export function simApply(state: Uint8Array | number[], seat: number, order_json: string, now: bigint): Uint8Array;

export function simJoin(state: Uint8Array | number[], authority: Uint8Array | number[], callsign: string, now: bigint): Uint8Array;

export function simNew(config_json: string, creator: Uint8Array | number[], now: bigint): Uint8Array;

export function simPickRealm(state: Uint8Array | number[], seat: number, realm: number): Uint8Array;

export function simStart(state: Uint8Array | number[], seed: Uint8Array | number[], now: bigint): Uint8Array;

export function worldView(state: Uint8Array | number[], now: bigint, match_id: string, program_id: string): string;
