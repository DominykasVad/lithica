import { MACRO } from "@/text/rehype";

export type MarkKind = "macro" | "em" | "strong" | "picture";

export interface Mark {
  from: number;
  to: number;
  kind: MarkKind;
}

// a picture, `**…**` or `*…*`, each within its line; none inside another
const STYLED =
  /(!\[[^\]\n]*\]\([^)\n]*\)|<img\b[^>]*>)|(\*\*(?![\s*])[^*\n]+\*\*)|\*(?![\s*])[^*\n]+\*/gi;
const MACROS = new RegExp(MACRO, "g");

/**
 * What the large editor colours in a text: macros (what counts as one is the
 * preview's rule), emphasis and pictures. Not Markdown: a card's text is read
 * by programs that each know another part of it.
 */
export function textMarks(text: string): Mark[] {
  const marks: Mark[] = [];
  for (const { 0: whole, 1: picture, 2: strong, index } of text.matchAll(STYLED)) {
    const kind = picture ? "picture" : strong ? "strong" : "em";
    marks.push({ from: index, to: index + whole.length, kind });
  }
  for (const { 0: whole, index } of text.matchAll(MACROS)) {
    marks.push({ from: index, to: index + whole.length, kind: "macro" });
  }
  return marks.sort((a, b) => a.from - b.from || b.to - a.to);
}
