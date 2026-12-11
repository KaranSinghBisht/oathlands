import { codeSentence, programCode } from "./program.ts";
import { TxFailure } from "./solana.ts";

export function errorSentence(logs: readonly string[]): string | undefined {
  // The program logs the engine sentence immediately before its Anchor error.
  for (let i = logs.length - 1; i >= 0; i--) {
    const anchor = /^Program log: AnchorError .*Error Code: (\w+)\. Error Number: (\d+)\./.exec(logs[i]);
    if (!anchor) continue;
    const [, code, number] = anchor;
    if (Number(number) >= 6000 && Number(number) < programCode("InvalidMatchData")!) {
      const sentence = /^Program log: (.{1,512})$/.exec(logs[i - 1] ?? "")?.[1];
      if (sentence && !/^(?:Instruction: |AnchorError |Left:|Right:)/.test(sentence)) return sentence;
    }
    return codeSentence(code);
  }
  return undefined;
}

export function transactionRefusal(error: unknown): string | undefined {
  if (!(error instanceof TxFailure)) return undefined;
  const sentence = errorSentence(error.logs);
  if (sentence) return sentence;
  const detail = JSON.stringify(error.code) ?? "";
  for (const name of ["StaleMove", "SeatSignerRequired"]) {
    const code = programCode(name)!;
    const match = new RegExp(`\\b${name}\\b|"Custom":${code}\\b|custom program error: 0x${code.toString(16)}\\b`, "i");
    if (match.test(detail)) return codeSentence(name);
  }
  return undefined;
}

/** Resolve rule indices against this match's public standings, including seats with no realm pick yet. */
export function readableReason(reason: string, realms: { seat: number; realm: string | null }[] = []) {
  const tracks = ["war", "crown", "coin", "lore"];
  return reason.replace(/\btrack (\d+)\b/g, (_, id: string) => tracks[Number(id)] ?? "that track")
    .replace(/\bseat (\d+)\b/g, (_, id: string) => realms.find(row => row.seat === Number(id))?.realm ?? "that realm");
}
