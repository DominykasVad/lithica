import { findProblem } from "@/card/jsonProblem";

/** Where a text stops being JSON, to be marked there; empty when it is JSON. */
export function jsonErrors(
  text: string,
): { from: number; to: number; message: string }[] {
  const problem = findProblem(text);
  if (!problem) {
    return [];
  }
  const { at, what } = problem;
  const char = text.codePointAt(at);
  // the whole character; at a line's end there is none to mark
  const length = char === undefined || char === 10 ? 0 : char > 0xffff ? 2 : 1;
  return [{ from: at, to: at + length, message: what }];
}
