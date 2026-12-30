/**
 * Raw JSON of a document as the editors read and write it: numbers to the
 * digit, texts as fields show them, and what is typed as JSON.
 */
import { jsonProblem } from "./jsonProblem";

export type Json = Record<string, unknown>;

/** A field without a place of its own, as typed: read once, as it is typed. */
export interface OtherEdit {
  text: string;
  /** the value to save, if `changed`; extensions without the keys that have fields */
  value: unknown;
  /** it isn't what the card has, however it is written */
  changed: boolean;
  /** why it can't be saved: then `value` is none */
  problem: string | null;
}

export function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * JSON as an object, its numbers kept to the digit: a whole number too large
 * for JavaScript would come out as another one, so it stays as it is written
 * (JSON.stringify writes it back). Browsers without `JSON.rawJSON` read it
 * as they read any number.
 */
export function parseExact(text: string): unknown {
  const { rawJSON } = JSON as { rawJSON?: (source: string) => unknown };
  const reviver = (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    !Number.isSafeInteger(value) &&
    rawJSON &&
    context?.source
      ? rawJSON(context.source)
      : value;
  return JSON.parse(text, reviver);
}

/** The value as a field shows it: a textarea has only `\n`; what is no text is empty. */
export function shown(value: unknown, oneLine = false): string {
  if (typeof value !== "string") {
    return "";
  }
  return oneLine ? value.replace(/[\r\n]/g, "") : value.replace(/\r\n?/g, "\n");
}

/** The value to save for a text: the card's own while it shows the same. */
export function edited(raw: unknown, text: string, oneLine = false): unknown {
  if (text === shown(raw, oneLine)) {
    return raw;
  }
  // a text whose line breaks were all \r\n gets them back
  const onlyCrLf =
    typeof raw === "string" &&
    raw.includes("\r\n") &&
    !/[\r\n]/.test(raw.replaceAll("\r\n", ""));
  return onlyCrLf ? text.replaceAll("\n", "\r\n") : text;
}

export const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export const isBlank = (text: string) => text.trim() === "";

export const sameList = (left: readonly unknown[], right: readonly unknown[]) =>
  left.length === right.length && left.every((one, i) => one === right[i]);

/** A value as it is shown and edited: JSON, two spaces. */
export const asJson = (value: unknown): string => JSON.stringify(value, null, 2) ?? "";

/** The keys of the extensions that have fields of their own, and where those are. */
export interface FormKeys {
  keys: ReadonlySet<string>;
  /** said where the extensions are shown without them */
  elsewhere: string;
}

/** The extensions without the keys that have fields of their own. */
export function withoutKeys(extensions: unknown, { keys }: FormKeys): unknown {
  return isObject(extensions)
    ? Object.fromEntries(Object.entries(extensions).filter(([key]) => !keys.has(key)))
    : extensions;
}

/**
 * What was typed as JSON for a field, read against what the document has.
 * `form` is given for the extensions: the keys that can't be typed here.
 */
export function jsonEdit(raw: unknown, text: string, form?: FormKeys): OtherEdit {
  const before = form ? withoutKeys(raw, form) : raw;
  const same = { text, value: undefined, changed: false, problem: null };
  if (text === asJson(before)) {
    return same;
  }
  const wrong = (problem: string) => ({ ...same, changed: true, problem });
  let value: unknown;
  try {
    value = parseExact(text);
  } catch {
    return wrong(jsonProblem(text));
  }
  if (JSON.stringify(value) === JSON.stringify(before)) {
    return same;
  }
  if (form) {
    if (!isObject(value)) {
      return wrong("This has to be an object: { \u2026 }.");
    }
    const taken = Object.keys(value).find((key) => form.keys.has(key));
    if (taken !== undefined) {
      return wrong(`${taken} can\u2019t be set here. ${form.elsewhere}`);
    }
  }
  return { ...same, value, changed: true };
}
