import { codeSentence } from "./program.ts";
import { TxFailure } from "./solana.ts";

export function errorSentence(logs: readonly string[]): string | undefined {
  // The program logs the engine sentence immediately before its Anchor error.
  for (let i = logs.length - 1; i >= 0; i--) {
    const anchor = /^Program log: AnchorError .*Error Code: (\w+)\. Error Number: (\d+)\./.exec(logs[i]);
    if (!anchor) continue;
    const [, code, number] = anchor;
    if (Number(number) >= 6000 && Number(number) <= 6058) {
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
  if (/\bStaleMove\b|\b6062\b/.test(JSON.stringify(error.code))) return codeSentence("StaleMove");
  return undefined;
}
