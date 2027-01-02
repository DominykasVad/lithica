/** Putting a picture of the site into a card's text, without React. */

/** What is put in place of `from` to `to`, and where the cursor is after it. */
export interface Insertion {
  from: number;
  to: number;
  insert: string;
  cursor: number;
}

/**
 * A description as Markdown's `![…]` takes it. Beyond the brackets and the
 * backslash, what could begin code, a tag or an entity: it would swallow the
 * picture, or be read as something else. The server finds tags without regard
 * to a backslash, so a `<` has to be an entity.
 */
function escapeDescription(description: string): string {
  return description
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/&(?=#?\w+;)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/[\\[\]`]/g, "\\$&");
}

/** The address a text names a picture of the site by. */
export const pictureAddress = (id: number): string => `lithica:post/${id}`;

/** A picture of the site as a card's text names it. */
export const pictureText = (id: number, description: string): string =>
  `![${escapeDescription(description)}](${pictureAddress(id)})`;

/** The line breaks to add (0 to 2) so that one blank line is between. */
function missingBreaks(beside: Iterable<string>): number {
  let found = 0;
  for (const character of beside) {
    if (character === "\n") {
      found += 1;
      if (found === 2) {
        return 0;
      }
    } else if (!/[ \t\r]/.test(character)) {
      return 2 - found;
    }
  }
  // nothing else is there: the text begins or ends here
  return 0;
}

function* backwards(text: string): Generator<string> {
  for (let i = text.length - 1; i >= 0; i--) {
    yield text[i] ?? "";
  }
}

/**
 * Where `picture` goes when it is put into `text` in place of `from` to `to`:
 * a paragraph of its own, one blank line before and after it. The spaces
 * beside it go, as they would begin or end a line.
 */
export function pictureInsertion(
  text: string,
  from: number,
  to: number,
  picture: string,
): Insertion {
  const isSpace = (at: number) => text[at] === " " || text[at] === "\t";
  let start = Math.min(from, text.length);
  let end = Math.min(Math.max(start, to), text.length);
  while (start > 0 && isSpace(start - 1)) {
    start--;
  }
  while (end < text.length && isSpace(end)) {
    end++;
  }
  const lineBreak = text.includes("\r\n") ? "\r\n" : "\n";
  const before = lineBreak.repeat(missingBreaks(backwards(text.slice(0, start))));
  const after = lineBreak.repeat(missingBreaks(text.slice(end)));
  return {
    from: start,
    to: end,
    insert: before + picture + after,
    cursor: start + before.length + picture.length,
  };
}
