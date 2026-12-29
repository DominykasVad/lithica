/**
 * The macros the large editor offers: two that are always there, and the
 * account's own, kept in one setting as a name per line, without braces.
 */
import { fitsSetting, useSetting } from "@/app/settings";

export const FIXED_MACROS: readonly string[] = ["char", "user"];

/** A macro as it stands in a text. */
export const macroText = (name: string): string => `{{${name}}}`;

/** What stands before the cursor when a macro is being typed. */
export const MACRO_START = /\{\{[^{}\n]*$/;

/**
 * How many characters after the cursor belong to the macro being typed, as
 * the `}}` that closed itself: a macro put in there takes their place.
 */
export const macroRest = (after: string): number =>
  (/^\w*\}\}|^\}/.exec(after)?.[0] ?? "").length;

/**
 * The name in what was typed. Braces around it are dropped, those inside
 * (`random:{{char}},b`) stay; what can't be stored becomes a space.
 */
export function macroName(typed: string): string {
  let name = typed.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]+/gu, " ").trim();
  while (name.startsWith("{") && name.endsWith("}")) {
    name = name.slice(1, -1).trim();
  }
  // only one side typed
  if (!name.includes("}")) {
    name = name.replace(/^\{+/, "");
  } else if (!name.includes("{")) {
    name = name.replace(/\}+$/, "");
  }
  return name.trim();
}

/** The own macros in the setting's text. */
export function ownMacros(setting: string): string[] {
  const names = setting.split("\n").map(macroName).filter(Boolean);
  return [...new Set(names)].filter((name) => !FIXED_MACROS.includes(name));
}

export const macrosSetting = (names: readonly string[]): string => names.join("\n");

export const NO_ROOM = "No room for more macros.";

/** The own macros with what was typed added, or why it isn't. */
export function withMacro(
  names: readonly string[],
  typed: string,
): { names: readonly string[]; problem: string | null } {
  const name = macroName(typed);
  if (!name || names.includes(name) || FIXED_MACROS.includes(name)) {
    return { names, problem: null };
  }
  const more = [...names, name];
  return fitsSetting(macrosSetting(more))
    ? { names: more, problem: null }
    : { names, problem: NO_ROOM };
}

/** The account's own macros, and the way to change them. */
export function useOwnMacros(): [string[], (names: readonly string[]) => void] {
  const [setting, setSetting] = useSetting("macros");
  return [ownMacros(setting), (names) => setSetting(macrosSetting(names))];
}
