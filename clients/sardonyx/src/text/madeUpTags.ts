/**
 * Markdown reads any tag alone on its line as the start of an HTML block, up
 * to the next empty line, whatever its name. This remark plugin leaves that
 * to real HTML: a line that starts with a made-up tag (htmlNames.ts) is
 * ordinary text, so the Markdown under it is read. Within the text, the tag
 * is still found by Markdown's own rule for inline HTML, whole and as
 * written; htmlAsText then shows it.
 */

import { isHtmlName } from "./htmlNames";

// The few shapes of micromark, the Markdown parser, that this step touches.
type Code = number | null;
type State = (code: Code) => State | undefined;
interface Effects {
  enter(type: string): void;
  exit(type: string): void;
  consume(code: Code): void;
  check(construct: Construct, ok: State, nok: State): State;
}
interface Context {
  parser: { constructs: { flow: Record<number, Construct | Construct[]> } };
}
interface Construct {
  name?: string;
  partial?: boolean;
  concrete?: boolean;
  tokenize(this: Context, effects: Effects, ok: State, nok: State): State;
  resolveTo?(events: unknown[], context: Context): unknown[];
}

const LESS_THAN = 60;
const SLASH = 47;
const HTML_FLOW = "htmlFlow";

/** Looks ahead for `<name` or `</name` of a made-up name. */
const madeUpName: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    let name = "";
    const inName: State = (code) => {
      const char = code !== null && code > 0 ? String.fromCodePoint(code) : "";
      if (/^[a-z0-9-]$/i.test(char)) {
        name += char;
        effects.consume(code);
        return inName;
      }
      effects.exit("madeUpName");
      return name && !isHtmlName(name) ? ok(code) : nok(code);
    };
    return (code) => {
      effects.enter("madeUpName");
      effects.consume(code);
      return (next) => {
        if (next !== SLASH) {
          return inName(next);
        }
        effects.consume(next);
        return inName;
      };
    };
  },
};

/** Markdown's own rule for HTML blocks, which this one stands in for. */
function htmlFlow(context: Context): Construct {
  const rules = [context.parser.constructs.flow[LESS_THAN] ?? []].flat();
  const rule = rules.find((one) => one.name === HTML_FLOW);
  if (!rule) {
    throw new Error("micromark has no htmlFlow rule");
  }
  return rule;
}

const realHtmlFlow: Construct = {
  concrete: true,
  tokenize(effects, ok, nok) {
    // called with this context, which says whether a paragraph is interrupted
    const html = htmlFlow(this).tokenize.call(this, effects, ok, nok);
    return effects.check(madeUpName, nok, html);
  },
  resolveTo(events, context) {
    return htmlFlow(context).resolveTo?.(events, context) ?? events;
  },
};

/** The remark plugin: made-up tags start no HTML block. */
export function madeUpTagsInText(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  data.micromarkExtensions ??= [];
  data.micromarkExtensions.push({
    flow: { [LESS_THAN]: realHtmlFlow },
    disable: { null: [HTML_FLOW] },
  });
}
