/**
 * Where a text stops being JSON, for people. `JSON.parse` decides whether it
 * is JSON; what it says of the place differs between browsers, and Safari
 * says nothing, so this looks for it once parsing has failed.
 */

export interface Problem {
  /** the place in the text; its length when the text ends too early */
  at: number;
  what: string;
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /true|false|null/y;
const ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;

/** Where the match of a sticky pattern at this place ends, or -1. */
function endOf(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : -1;
}

/** Where the text in quotes that starts here ends, or what is wrong in it. */
function endOfText(text: string, start: number): number | Problem {
  let at = start + 1;
  for (;;) {
    const char = text[at];
    if (char === undefined) {
      return { at: start, what: "this text has no closing quote" };
    }
    if (char === '"') {
      return at + 1;
    }
    if (char === "\n") {
      return { at, what: "the line ends inside a text (a line break is written \\n)" };
    }
    if (char < " ") {
      return { at, what: "a character that has to be escaped, like a tab (\\t)" };
    }
    if (char === "\\") {
      const end = endOf(ESCAPE, text, at);
      if (end < 0) {
        return { at, what: "an unknown escape (a backslash is written \\\\)" };
      }
      at = end;
    } else {
      at++;
    }
  }
}

/** The first thing that keeps a text from being JSON; null when it is JSON. */
export function findProblem(text: string): Problem | null {
  // what may come next; "first": the list or object may also end
  let next: "value" | "first value" | "name" | "first name" | "end" = "value";
  const open: ("{" | "[")[] = [];
  let at = 0;
  for (;;) {
    while (/[ \t\r\n]/.test(text[at] ?? "")) {
      at++;
    }
    const char = text[at];
    if (next === "end") {
      const inside = open.at(-1);
      if (inside === undefined) {
        return char === undefined ? null : { at, what: "nothing may follow the value" };
      }
      const close = inside === "{" ? "}" : "]";
      if (char === close) {
        open.pop();
      } else if (char === ",") {
        next = inside === "{" ? "name" : "value";
      } else {
        return { at, what: `a comma or ${close} is expected` };
      }
      at++;
    } else if (
      (next === "first value" && char === "]") ||
      (next === "first name" && char === "}")
    ) {
      open.pop();
      next = "end";
      at++;
    } else if (next === "name" || next === "first name") {
      if (char !== '"') {
        return { at, what: "a name in double quotes is expected" };
      }
      const end = endOfText(text, at);
      if (typeof end !== "number") {
        return end;
      }
      at = end;
      while (/[ \t\r\n]/.test(text[at] ?? "")) {
        at++;
      }
      if (text[at] !== ":") {
        return { at, what: "a colon is expected after the name" };
      }
      next = "value";
      at++;
    } else if (char === "{" || char === "[") {
      open.push(char);
      next = char === "{" ? "first name" : "first value";
      at++;
    } else {
      const end =
        char === '"'
          ? endOfText(text, at)
          : Math.max(endOf(NUMBER, text, at), endOf(WORD, text, at));
      if (typeof end !== "number") {
        return end;
      }
      if (end < 0) {
        return { at, what: "a value is expected" };
      }
      next = "end";
      at = end;
    }
  }
}

/** What is wrong with a text that isn't JSON, and where. */
export function jsonProblem(text: string): string {
  const problem = findProblem(text);
  if (!problem) {
    return "This is not JSON.";
  }
  const before = text.slice(0, problem.at).split("\n");
  // characters as they are counted by eye, not halves of an emoji
  const column = [...(before.at(-1) ?? "")].length + 1;
  return `Line ${before.length}, column ${column}: ${problem.what}.`;
}
