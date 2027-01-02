/**
 * Styled card text (5.4b): the card's HTML and CSS as written, shown in a
 * sandboxed frame (public/frame/card-text.html) and never in the app's
 * page. Here: what goes into the frame, which outside hosts a card names,
 * and the one message the page takes from the frame.
 */
import Markdown from "react-markdown";
import { isHtmlName } from "./htmlNames";
import { decodeEntities } from "./htmlText";
import { lookupCardImage, macros } from "./rehype";

/** The frame's page: without images (the default), and with them. */
const BASE = import.meta.env.BASE_URL;
export const FRAME_URL = {
  plain: `${BASE}frame/card-text.html`,
  images: `${BASE}frame/card-text-images.html`,
} as const;

/** Scripts (the frame's own; its policy lets run no other) and new tabs; never the same origin. */
export const FRAME_SANDBOX =
  "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export const CONTENT_MESSAGE = "sardonyx-card-text";
export const HEIGHT_MESSAGE = "sardonyx-card-text-height";

// what the page takes of a frame's height, in CSS pixels
export const MIN_HEIGHT = 16;
export const MAX_HEIGHT = 100_000;

/**
 * The height a frame reports, or null for any other message: one not from
 * that frame's window, of another kind, or without a finite number. Clamped
 * to [MIN_HEIGHT, MAX_HEIGHT].
 */
export function heightFrom(event: MessageEvent, frame: Window | null): number | null {
  if (!frame || event.source !== frame) {
    return null;
  }
  const data: unknown = event.data;
  if (
    typeof data !== "object" ||
    data === null ||
    !("type" in data) ||
    data.type !== HEIGHT_MESSAGE ||
    !("height" in data) ||
    typeof data.height !== "number" ||
    !Number.isFinite(data.height)
  ) {
    return null;
  }
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(data.height)));
}

// a whole tag, quoted values with `>` in them; and the name of any tag, also
// of one that starts inside something else
const WHOLE_TAG = /<\/?([a-z][^\s/<>"']*)(?![^\s/<>"'])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
const TAG_START = /<\/?([a-z][^\s/<>]*)(?![^\s/<>])(?=[^>]*>)/gi;

/**
 * Whether Styled shows the text in a frame: when it holds HTML, or Markdown
 * pictures (Readable shows neither). Other text is shown as Readable, and so
 * is one whose only tags are made up: the browser would hide them.
 */
export function needsFrame(text: string): boolean {
  if (/!\[[^[\]]{0,999}\]\(/.test(text)) {
    return true;
  }
  // without the made-up tags, whose attributes may hold a `<b>`
  const rest = text.replace(WHOLE_TAG, (tag, name: string) =>
    isHtmlName(name) ? tag : " ",
  );
  return [...rest.matchAll(TAG_START)].some((match) => isHtmlName(match[1] ?? ""));
}

// where a card names a picture: src=, background=, srcset=, CSS url(),
// Markdown's ![alt](url)
const SOURCES = [
  /\b(?:src|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
  /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi,
  /!\[[^[\]]{0,999}\]\(\s*<?([^)\s>]+)/g,
];
const SRCSET = /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

// where CSS is: a <style> element's content, a style attribute's value
const CSS =
  /(<style(?=[\s/>])[^<>]*>)([\s\S]*?)(?=<\/style(?=[\s/>])|$)|(\bstyle\s*=\s*["'])((?<=")[^"]*|(?<=')[^']*)/gi;
// as the server reads CSS (image_links.py): url() as an address, a malformed
// url(), a comment, strings (they end with their line), an escape, then what
// begins and ends an at-rule. No part may take more than linear time.
const CSS_TOKEN = new RegExp(
  [
    /(?<![\w-])url\(\s*(?:"([^"\n]*)"\s*|'([^'\n]*)'\s*|([^\s"'()]+)\s*)\)/,
    /(?<![\w-])url\(\s*(?!["'\s])[^)\\]*(?:\\[\s\S][^)\\]*)*\)?/,
    /\/\*[\s\S]*?(?:\*\/|$)/,
    /"[^"\\\n\r\f]*(?:\\[\s\S][^"\\\n\r\f]*)*"?/,
    /'[^'\\\n\r\f]*(?:\\[\s\S][^'\\\n\r\f]*)*'?/,
    /\\[^\w\s]/,
    /@(?:import|font-face)(?![\w-])/,
    /[{};]/,
  ]
    .map((part) => part.source)
    .join("|"),
  "gi",
);

/**
 * CSS without its comments and its `@import` and `@font-face` rules, each
 * as far as a browser reads it. The font files go to `fonts`.
 */
function picturesCss(css: string, fonts: string[]): string {
  let kept = "";
  let from = 0;
  let rule: string | null = null;
  let depth = 0;
  for (const match of css.matchAll(CSS_TOKEN)) {
    const token = match[0];
    const end = match.index + token.length;
    if (rule === null) {
      if (token.startsWith("@") || token.startsWith("/*")) {
        kept += `${css.slice(from, match.index)} `;
        from = end;
        rule = token.startsWith("@") ? token.toLowerCase() : null;
        depth = 0;
      }
      continue;
    }
    const url = match[1] ?? match[2] ?? match[3];
    if (url && rule === "@font-face") {
      fonts.push(url);
    } else if (token === "{") {
      depth += 1;
    } else if (token === "}") {
      depth -= 1;
    }
    if ((token === "}" && depth <= 0) || (token === ";" && depth === 0)) {
      rule = null;
      from = end;
    }
  }
  return rule === null ? kept + css.slice(from) : kept;
}

function hostOf(url: string): string | null {
  try {
    // a protocol-relative URL as https, the only way it could load
    const parsed = new URL(url.trim().replace(/^\/\//, "https://"));
    return parsed.protocol === "https:" ? parsed.host : null;
  } catch {
    // relative, or no URL: nothing the frame would fetch from another site
    return null;
  }
}

interface LinkedUrl {
  url: string;
  font: boolean;
}

/** The pictures and font files the texts name; an imported stylesheet is neither. */
function* linkedUrls(texts: readonly string[]): Generator<LinkedUrl> {
  for (const source of texts) {
    if (!source || !/(src|url\(|background|!\[)/i.test(source)) {
      continue;
    }
    const fonts: string[] = [];
    const text = source.replace(
      CSS,
      (_, tag?: string, css?: string, attribute?: string, value?: string) =>
        tag !== undefined
          ? tag + picturesCss(css ?? "", fonts)
          : // a style attribute holds no rules: no font loads from one
            attribute + picturesCss(value ?? "", []),
    );
    for (const pattern of SOURCES) {
      for (const match of text.matchAll(pattern)) {
        const url = (match[1] ?? match[2] ?? match[3])?.trim();
        if (url) {
          yield { url, font: false };
        }
      }
    }
    for (const match of text.matchAll(SRCSET)) {
      for (const candidate of (match[1] ?? match[2] ?? "").split(",")) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url) {
          yield { url, font: false };
        }
      }
    }
    for (const font of fonts) {
      const url = font.trim();
      if (url) {
        yield { url, font: true };
      }
    }
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** Hosts the frame would load from, and what it would load there. */
export interface LinkedHosts {
  hosts: readonly string[];
  pictures: boolean;
  fonts: boolean;
}

/**
 * The hosts of the pictures and fonts a card's text names, read from the
 * text (nothing is fetched), in their first order. Only https ones: the
 * frame loads nothing else. URLs present in `archived` are left out.
 */
export function imageHosts(
  texts: readonly string[],
  archived?: ReadonlyMap<string, string>,
): LinkedHosts {
  const hosts = new Set<string>();
  let pictures = false;
  let fonts = false;
  for (const { url, font } of linkedUrls(texts)) {
    if (archived && (archived.has(url) || archived.has(decodeEntities(url)))) {
      continue;
    }
    const host = hostOf(url);
    if (host) {
      hosts.add(host);
      pictures ||= !font;
      fonts ||= font;
    }
  }
  return { hosts: [...hosts], pictures, fonts };
}

/** The hosts of several texts as one answer, in alphabetical order. */
export function joinHosts(all: readonly LinkedHosts[]): LinkedHosts {
  return {
    hosts: [...new Set(all.flatMap((one) => one.hosts))].sort(),
    pictures: all.some((one) => one.pictures),
    fonts: all.some((one) => one.fonts),
  };
}

/**
 * Whether any text names an http or https picture (Markdown, HTML, CSS or
 * srcset), or any asset URI is one. Nothing is fetched.
 */
export function hasLinkedImage(
  texts: readonly string[],
  assetUris: readonly string[] = [],
): boolean {
  for (const uri of assetUris) {
    if (isHttpUrl(uri)) {
      return true;
    }
  }
  for (const { url, font } of linkedUrls(texts)) {
    if (!font && isHttpUrl(url)) {
      return true;
    }
  }
  return false;
}

/** How many different http(s) pictures a text names. */
export function linkedImageCount(text: string): number {
  const urls = new Set<string>();
  for (const { url, font } of linkedUrls([text])) {
    if (!font && isHttpUrl(url)) {
      urls.add(decodeEntities(url));
    }
  }
  return urls.size;
}

const LOCAL_POST_PATH = "/data/posts/";

function toLocalPostUrl(contentUrl: string, origin: string): string | null {
  const trimmed = contentUrl.trim();
  if (!trimmed || trimmed.startsWith("//")) {
    return null;
  }
  const relativeCandidate = trimmed.startsWith("data/posts/") ? `/${trimmed}` : trimmed;
  if (relativeCandidate.startsWith(LOCAL_POST_PATH)) {
    if (
      relativeCandidate.includes("//") ||
      relativeCandidate.includes("\\") ||
      relativeCandidate.includes("..")
    ) {
      return null;
    }
    return relativeCandidate;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== origin || !parsed.pathname.startsWith(LOCAL_POST_PATH)) {
      return null;
    }
    const relative = `${parsed.pathname}${parsed.search}`;
    if (relative.includes("//") || relative.includes("\\") || relative.includes("..")) {
      return null;
    }
    return relative;
  } catch {
    return null;
  }
}

/**
 * Build the `images` map sent to the styled frame: only entries whose
 * `contentUrl` is a relative `/data/posts/...` path or a same-origin URL with
 * that path (rewritten to the relative path). When `html` is provided, also
 * maps any embedded (`embeded://` / `embedded://`, any case or percent-encoded)
 * picture addresses present in `html` that resolve in `images`. All other
 * entries are omitted.
 */
export function frameImageMap(
  images: ReadonlyMap<string, string>,
  origin: string = window.location.origin,
  html?: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, contentUrl] of images) {
    const local = toLocalPostUrl(contentUrl, origin);
    if (local !== null) {
      result[key] = local;
    }
  }
  if (html && images.size > 0) {
    for (const { url, font } of linkedUrls([html])) {
      if (font) {
        continue;
      }
      const raw = url.trim();
      const decoded = decodeEntities(raw).trim();
      for (const candidate of decoded === raw ? [raw] : [raw, decoded]) {
        if (!candidate || candidate in result) {
          continue;
        }
        const resolved = lookupCardImage(candidate, images);
        if (resolved !== undefined) {
          const local = toLocalPostUrl(resolved, origin);
          if (local !== null) {
            result[candidate] = local;
          }
        }
      }
    }
  }
  return result;
}

// The few hast shapes the serialiser writes.
interface Node {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// hast names properties as the DOM does: className, htmlFor, dataMacro
function attributeName(property: string): string {
  if (property === "className") {
    return "class";
  }
  if (property === "htmlFor") {
    return "for";
  }
  if (/^(data|aria)[A-Z]/.test(property)) {
    return property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  }
  return property.toLowerCase();
}

/** HTML of a hast tree; raw HTML of the card as it is written. */
export function toHtml(node: Node): string {
  switch (node.type) {
    case "root":
      return (node.children ?? []).map(toHtml).join("");
    case "text":
      return escapeText(node.value ?? "");
    case "raw":
      return node.value ?? "";
    case "element": {
      const tag = node.tagName ?? "span";
      const attributes = Object.entries(node.properties ?? {})
        .filter(([, value]) => value !== false && value !== null && value !== undefined)
        .map(([property, value]) =>
          value === true
            ? ` ${attributeName(property)}`
            : ` ${attributeName(property)}="${escapeAttribute(
                Array.isArray(value) ? value.join(" ") : String(value),
              )}"`,
        )
        .join("");
      return VOID.has(tag)
        ? `<${tag}${attributes}>`
        : `<${tag}${attributes}>${(node.children ?? []).map(toHtml).join("")}</${tag}>`;
    }
    default:
      // comments, doctypes: nothing to show
      return "";
  }
}

/**
 * The HTML the frame shows for card text: its Markdown made HTML, its own
 * HTML kept as written, macros marked for the frame's style. Built from the
 * tree react-markdown makes, not by rendering it: nothing of it is drawn in
 * the app's page.
 */
export function styledHtml(text: string): string {
  let html = "";
  // calling the component runs its pipeline; the last step writes the tree
  // out there and then, before react-markdown's own last step changes it
  Markdown({
    children: text,
    rehypePlugins: [
      [macros, { className: ["sx-macro"] }],
      () => (root: Node) => {
        html = toHtml(root);
      },
    ],
  });
  return `<div class="sx-markdown">${html}</div>`;
}
