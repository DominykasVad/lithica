/** The keys of a lorebook entry as they are typed. */

/** A whole `/pattern/flags`, whatever commas are in it. */
const REGEX = /^\/(?:[^\\]|\\.)+\/[a-z]*$/su;

/**
 * The keys in a text: they end at a comma or a line break. One that starts
 * with `/` is a regular expression, whose commas are part of it: it ends at
 * the first comma after its closing `/`. `rest` is what has not ended yet.
 */
export function splitKeys(text: string): { keys: string[]; rest: string } {
  const keys: string[] = [];
  let rest = "";
  const end = () => {
    if (rest.trim()) {
      keys.push(rest.trim());
    }
    rest = "";
  };
  const isOpen = () => rest.trim().startsWith("/") && !REGEX.test(rest.trim());
  for (const char of text) {
    if (char === "\n" || char === "\r" || (char === "," && !isOpen())) {
      end();
    } else {
      rest += char;
    }
  }
  return { keys, rest: rest.trimStart() };
}

/** All of the keys in a text, the last one ended or not. */
export function keysIn(text: string): string[] {
  const { keys, rest } = splitKeys(text);
  return rest.trim() ? [...keys, rest.trim()] : keys;
}

/** The keys with others at the end, but none twice; capitals count. */
export const withKeys = (keys: readonly string[], added: readonly string[]) => [
  ...keys,
  ...[...new Set(added)].filter((key) => !keys.includes(key)),
];

/** A key on a line of its own. */
export const keyLine = (key: string) => key.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** The keys of a text with one to a line; a line that shows a known key is that key. */
export function keysOfLines(text: string, known: readonly string[]): string[] {
  const keys = new Map(known.map((key) => [keyLine(key), key]));
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => keys.get(line) ?? line);
}
