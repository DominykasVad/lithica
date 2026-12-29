/**
 * What a card file says of itself, read in the browser before it is sent:
 * its name, its creator, its tags and its picture. Everything read is text
 * or a picture for the page to show as such, never markup. The file is the
 * user's own, about to be uploaded, but read as if it were anybody's: sizes
 * checked before anything is read or inflated. Which card a file holds, and
 * which picture, is chosen as the server's cards module chooses.
 */

import { hasLinkedImage } from "@/text/styled";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const ZIP_SIGNATURE = [0x50, 0x4b, 3, 4];
// the most of a card's JSON (and of a chunk holding it) read here
const MAX_CARD_BYTES = 8 * 1024 * 1024;
// the most chunks of a PNG looked at
const MAX_PNG_CHUNKS = 10_000;
// a CHARX's central directory is read from at most this much of its end
const MAX_DIRECTORY_BYTES = 1024 * 1024;
/** The largest picture shown of a card, unpacked. */
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
// how much of a name is kept, as the site keeps of it for its lists
const MAX_NAME = 200;
// how many of a card's tags the site puts on its post
const MAX_CARD_TAGS = 99;

export interface Card {
  /** the character's name and the creator, as written; "" where not given */
  name: string;
  creator: string;
  /** the tags the site would add, as it would write them, each once */
  tags: string[];
  /** the creator as a tag: the site adds it in any case */
  creatorTag: string;
  /** whether the card's texts, greetings or assets name an http(s) picture */
  hasLinkedPictures: boolean;
}

export type CardReading =
  | { kind: "card"; card: Card }
  /** not a card: a picture, a video, anything else */
  | { kind: "none" }
  /** too large or too damaged to say here what the site will find in it */
  | { kind: "unreadable" };

/** A file that holds a card, or may, that is not read here. */
class Unreadable extends Error {}

type Fields = Record<string, unknown>;

interface CardJson {
  v3: boolean;
  fields: Fields;
}

async function bytes(
  file: Blob,
  start: number,
  end: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

const latin1 = (data: Uint8Array) => new TextDecoder("latin1").decode(data);
const startsWith = (data: Uint8Array, start: readonly number[]) =>
  start.every((byte, i) => data[i] === byte);
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const asText = (value: unknown) => (typeof value === "string" ? value : "");

const V1_FIELDS = [
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
];

/** The card in a JSON text, or null where it is none. */
function parseCard(json: Uint8Array): CardJson | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch {
    return null;
  }
  if (!isObject(value)) {
    return null;
  }
  const spec = value.spec ?? null;
  if (spec === null) {
    // a V1 card is its bare fields
    const present = V1_FIELDS.filter((name) => name in value).map(
      (name) => value[name],
    );
    return typeof value.name === "string" &&
      present.length > 0 &&
      present.every((field) => typeof field === "string")
      ? { v3: false, fields: value }
      : null;
  }
  if (
    (spec !== "chara_card_v2" && spec !== "chara_card_v3") ||
    !isObject(value.data) ||
    typeof value.data.name !== "string"
  ) {
    return null;
  }
  return { v3: spec === "chara_card_v3", fields: value.data };
}

/** At most `limit` bytes of deflated data, inflated; null beyond it. */
async function inflate(
  data: Uint8Array,
  limit: number,
  format: "deflate" | "deflate-raw",
): Promise<Uint8Array<ArrayBuffer> | null> {
  const source = new Response(data as BodyInit).body;
  if (!source) {
    return null;
  }
  const stream = source.pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

interface CardChunk {
  type: string;
  keyword: string;
  start: number;
  end: number;
}

const TEXT_CHUNKS = ["tEXt", "zTXt", "iTXt"];

/** The text of a card's chunk; null where it is not what it says. */
async function chunkText(file: Blob, chunk: CardChunk): Promise<string | null> {
  if (chunk.end - chunk.start > MAX_CARD_BYTES) {
    throw new Unreadable();
  }
  let data = await bytes(file, chunk.start, chunk.end);
  let compressed = chunk.type === "zTXt";
  if (compressed) {
    // one byte for the compression method
    data = data.subarray(1);
  } else if (chunk.type === "iTXt") {
    // compression flag and method, language tag, translated keyword
    compressed = data[0] === 1;
    const language = data.indexOf(0, 2);
    const translated = language < 0 ? -1 : data.indexOf(0, language + 1);
    if (translated < 0) {
      return null;
    }
    data = data.subarray(translated + 1);
  }
  if (!compressed) {
    return latin1(data);
  }
  let inflated: Uint8Array | null;
  try {
    inflated = await inflate(data, MAX_CARD_BYTES, "deflate");
  } catch {
    return null;
  }
  if (!inflated) {
    throw new Unreadable();
  }
  return latin1(inflated);
}

/** A PNG's card: the first readable `ccv3` chunk, else the first `chara` one. */
async function pngCard(file: Blob): Promise<CardJson | null> {
  const found: CardChunk[] = [];
  let at = PNG_SIGNATURE.length;
  let chunks = 0;
  while (at + 8 <= file.size) {
    if (++chunks > MAX_PNG_CHUNKS) {
      // not read any further: a card may come after
      throw new Unreadable();
    }
    const header = await bytes(file, at, at + 8);
    const length = new DataView(header.buffer).getUint32(0);
    const type = latin1(header.subarray(4, 8));
    const start = at + 8;
    if (type === "IEND" || start + length > file.size) {
      break;
    }
    if (TEXT_CHUNKS.includes(type)) {
      const head = latin1(await bytes(file, start, start + Math.min(length, 6)));
      const keyword = ["ccv3", "chara"].find((one) => head.startsWith(`${one}\0`));
      if (keyword) {
        found.push({
          type,
          keyword,
          start: start + keyword.length + 1,
          end: start + length,
        });
      }
    }
    at = start + length + 4;
  }
  for (const keyword of ["ccv3", "chara"]) {
    for (const chunk of found.filter((one) => one.keyword === keyword)) {
      const text = await chunkText(file, chunk);
      let card: CardJson | null = null;
      try {
        card = text === null ? null : parseCard(fromBase64(text));
      } catch {
        // not base64
      }
      if (card && (keyword === "chara" || card.v3)) {
        return card;
      }
    }
  }
  if (found.length) {
    throw new Unreadable();
  }
  return null;
}

interface ZipEntry {
  name: string;
  method: number;
  compressed: number;
  uncompressed: number;
  /** where its local header is */
  local: number;
}

/** The entries of a ZIP, by its central directory. */
async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, file.size - MAX_DIRECTORY_BYTES);
  const tail = await bytes(file, tailStart, file.size);
  const view = new DataView(tail.buffer);
  // the end of central directory record, the last one in the file
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    throw new Unreadable();
  }
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const offset = view.getUint32(end + 16, true);
  // zip64, or a directory beyond what was read: not looked into
  if (offset === 0xffffffff || offset < tailStart || offset + size > file.size) {
    throw new Unreadable();
  }
  const entries: ZipEntry[] = [];
  let at = offset - tailStart;
  for (let n = 0; n < count && at + 46 <= tail.length; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) {
      throw new Unreadable();
    }
    const nameLength = view.getUint16(at + 28, true);
    entries.push({
      name: new TextDecoder().decode(tail.subarray(at + 46, at + 46 + nameLength)),
      method: view.getUint16(at + 10, true),
      compressed: view.getUint32(at + 20, true),
      uncompressed: view.getUint32(at + 24, true),
      local: view.getUint32(at + 42, true),
    });
    at +=
      46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** An entry's data, unpacked; null where it is larger than `limit` or broken. */
async function readEntry(
  file: Blob,
  entry: ZipEntry,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (entry.compressed > limit || entry.uncompressed > limit) {
    return null;
  }
  const header = await bytes(file, entry.local, entry.local + 30);
  const view = new DataView(header.buffer);
  if (header.length < 30 || view.getUint32(0, true) !== 0x04034b50) {
    return null;
  }
  const start = entry.local + 30 + view.getUint16(26, true) + view.getUint16(28, true);
  const data = await bytes(file, start, start + entry.compressed);
  if (entry.method === 0) {
    return data;
  }
  try {
    return entry.method === 8 ? await inflate(data, limit, "deflate-raw") : null;
  } catch {
    return null;
  }
}

/** A CHARX's card, its `card.json`, and the archive's entries. */
async function charxCard(
  file: Blob,
): Promise<{ card: CardJson; entries: ZipEntry[] } | null> {
  const entries = await zipEntries(file);
  const entry = entries.find((one) => one.name === "card.json");
  if (!entry) {
    // some other archive
    return null;
  }
  const json = await readEntry(file, entry, MAX_CARD_BYTES);
  const card = json && parseCard(json);
  if (!card?.v3) {
    throw new Unreadable();
  }
  return { card, entries };
}

/**
 * A text as a tag name, as the site makes one: lower case, whitespace as
 * `_`. (To the server a byte order mark is no whitespace; to `\s` it is.)
 */
export function tagName(text: string): string {
  return text
    .replaceAll("\0", "")
    .toWellFormed()
    .split(/[^\S\ufeff]+/)
    .filter(Boolean)
    .join("_")
    .toLowerCase();
}

/**
 * Every string in the card's own fields, skipping lorebook, assets and
 * extensions, of which only the Character's Note's text is read.
 */
function cardTexts(fields: Fields): string[] {
  const extensions = isObject(fields.extensions) ? fields.extensions : {};
  const note = isObject(extensions.depth_prompt) ? extensions.depth_prompt : {};
  const texts = [asText(note.prompt)];
  const stack: unknown[] = Object.entries(fields)
    .filter(
      ([key]) => key !== "extensions" && key !== "character_book" && key !== "assets",
    )
    .map(([, value]) => value);
  while (stack.length) {
    const value = stack.pop();
    if (typeof value === "string") {
      texts.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        stack.push(item);
      }
    } else if (isObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key !== "extensions") {
          stack.push(item);
        }
      }
    }
  }
  return texts;
}

function assetUris(fields: Fields): string[] {
  const assets = Array.isArray(fields.assets) ? fields.assets : [];
  return assets.flatMap((asset) =>
    isObject(asset) && typeof asset.uri === "string" ? [asset.uri] : [],
  );
}

function described({ fields }: CardJson): Card {
  const own = Array.isArray(fields.tags) ? fields.tags : [];
  const names = own.map((tag) => tagName(asText(tag))).filter(Boolean);
  return {
    name: asText(fields.name).trim().slice(0, MAX_NAME),
    creator: asText(fields.creator).trim().slice(0, MAX_NAME),
    tags: [...new Set(names)].slice(0, MAX_CARD_TAGS),
    creatorTag: tagName(asText(fields.creator)),
    hasLinkedPictures: hasLinkedImage(cardTexts(fields), assetUris(fields)),
  };
}

/** The card a file holds, if any. Never throws. */
export async function readCard(file: Blob): Promise<CardReading> {
  try {
    const head = await bytes(file, 0, PNG_SIGNATURE.length);
    const card = startsWith(head, PNG_SIGNATURE)
      ? await pngCard(file)
      : startsWith(head, ZIP_SIGNATURE)
        ? (await charxCard(file))?.card
        : null;
    return card ? { kind: "card", card: described(card) } : { kind: "none" };
  } catch {
    return { kind: "unreadable" };
  }
}

/** A picture a browser can draw, by its first bytes; null for anything else. */
function asPicture(data: Uint8Array<ArrayBuffer>): Blob | null {
  const head = latin1(data.subarray(0, 12));
  const type = startsWith(data, PNG_SIGNATURE)
    ? "image/png"
    : startsWith(data, [0xff, 0xd8, 0xff])
      ? "image/jpeg"
      : head.startsWith("GIF8")
        ? "image/gif"
        : head.startsWith("RIFF") && head.endsWith("WEBP")
          ? "image/webp"
          : /^ftypavi[fs]/.test(head.slice(4))
            ? "image/avif"
            : null;
  return type ? new Blob([data], { type }) : null;
}

const EMBEDDED_PREFIXES = ["embeded://", "embedded://", "__asset:"];

/** The URI of the main icon: the icon named `main`, or else the first. */
function mainIconUri(fields: Fields): string | null {
  const assets = Array.isArray(fields.assets) ? fields.assets : [];
  const icons = assets.filter(
    (asset): asset is Fields & { uri: string } =>
      isObject(asset) && asset.type === "icon" && typeof asset.uri === "string",
  );
  return (icons.find((icon) => icon.name === "main") ?? icons[0])?.uri ?? null;
}

/**
 * A card file's picture: a PNG is its own, a CHARX has its main icon. Null
 * where there is none in the file, or none that can be read within
 * MAX_PICTURE_BYTES; one elsewhere (`https:`) is never fetched.
 */
export async function cardPicture(file: Blob): Promise<Blob | null> {
  try {
    if (startsWith(await bytes(file, 0, PNG_SIGNATURE.length), PNG_SIGNATURE)) {
      return file.size <= MAX_PICTURE_BYTES
        ? file.slice(0, file.size, "image/png")
        : null;
    }
    const charx = await charxCard(file);
    const uri = charx && mainIconUri(charx.card.fields);
    if (!uri) {
      return null;
    }
    if (uri.startsWith("data:")) {
      const comma = uri.indexOf(",");
      return uri.slice(0, Math.max(comma, 0)).endsWith(";base64")
        ? asPicture(fromBase64(uri.slice(comma + 1)))
        : null;
    }
    const prefix = EMBEDDED_PREFIXES.find((one) => uri.startsWith(one));
    const path = prefix && uri.slice(prefix.length);
    const entry = path && charx.entries.find((one) => one.name === path);
    const data = entry ? await readEntry(file, entry, MAX_PICTURE_BYTES) : null;
    return data && asPicture(data);
  } catch {
    return null;
  }
}

/**
 * Whether the file is a card whose own tags include the site's NSFW tag:
 * the module puts a card's tags on its post, so the post will carry it
 * whatever the box says.
 */
export async function cardSaysNsfw(file: File, nsfwTag: string): Promise<boolean> {
  const reading = await readCard(file);
  return reading.kind === "card" && reading.card.tags.includes(tagName(nsfwTag));
}
