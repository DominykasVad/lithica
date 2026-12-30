import { describe, expect, it } from "vitest";
import { type Json, parseExact } from "./rawJson";
import {
  bookWithout,
  isSameJson,
  laterBookWithout,
  linkedAfter,
  separatedBook,
  specOf,
} from "./separating";

const TEXT = `{"name":"Tides","description":"All.","scan_depth":4,"token_budget":null,
"extensions":{"a":1},"odd":[1],"entries":[
{"id":12345678901234567890,"content":"Deep.\\r\\nCold.","unknown":{"b":[98765432109876543210]}},
"no entry",
{"id":"5","keys":"no list","enabled":"perhaps","extensions":null},
7,
{"id":5,"keys":["fog"]}]}`;
const BOOK = parseExact(TEXT) as Json;
const entries = (BOOK.entries as unknown[]).slice();
const at = (...places: number[]) => new Set(places);

describe("the new book", () => {
  it("has the entries whole and in order, and the settings that are there", () => {
    const book = separatedBook(BOOK, at(2, 0), "Tides, part 2");
    expect(JSON.stringify(book)).toBe(
      '{"name":"Tides, part 2","description":"","scan_depth":4,"token_budget":null,' +
        '"extensions":{},"entries":[' +
        '{"id":12345678901234567890,"content":"Deep.\\r\\nCold.","unknown":{"b":[98765432109876543210]}},' +
        '{"id":"5","keys":"no list","enabled":"perhaps","extensions":null}]}',
    );
    expect((book.entries as unknown[])[0]).toBe(entries[0]);
  });

  it("has no settings the old one hasn't", () => {
    expect(separatedBook({ entries: [{ id: 1 }] }, at(0), "New")).toEqual({
      name: "New",
      description: "",
      extensions: {},
      entries: [{ id: 1 }],
    });
  });

  it("is asked for in the old one's format", () => {
    expect([specOf("card_v2"), specOf("card_v3")]).toEqual(["v2", "v3"]);
  });
});

describe("the old book", () => {
  it("keeps the rest, what is no entry included", () => {
    const book = bookWithout(BOOK, at(0, 4));
    expect(book).toEqual({ ...BOOK, entries: ["no entry", entries[2], 7] });
    expect(Object.keys(book)).toEqual(Object.keys(BOOK));
    // the one read stays as it is
    expect(BOOK.entries).toEqual(entries);
  });

  it("changed since: loses only what is still as it was separated", () => {
    const later = parseExact(TEXT) as Json;
    const list = later.entries as unknown[];
    list.unshift({ id: 9 });
    later.name = "Ebb";
    expect(laterBookWithout(later, [entries[0], entries[4]])).toEqual({
      ...later,
      entries: [{ id: 9 }, "no entry", entries[2], 7],
    });
    // "5" isn't 5, and one changed is not the one separated
    list[5] = { id: "5", keys: ["fog"] };
    expect(laterBookWithout(later, [entries[4]])).toBeNull();
  });

  it("changed since: takes out one of two that are the same for each separated", () => {
    const same = { keys: ["sea"] };
    const later = { entries: [same, { ...same }, { ...same }] };
    expect(laterBookWithout(later, [same, same])).toEqual({ entries: [same] });
    expect(laterBookWithout({ entries: [same] }, [same, same])).toBeNull();
  });

  it("is told from another to the digit", () => {
    expect(isSameJson(BOOK, parseExact(TEXT))).toBe(true);
    expect(isSameJson(BOOK, parseExact(TEXT.replace("567890,", "567891,")))).toBe(
      false,
    );
  });
});

describe("a card's list", () => {
  it("gets the new one right after the old one, the others kept", () => {
    // 404 is one the card's answer doesn't show
    expect(linkedAfter([404, 12, 7], 12, 30)).toEqual([404, 12, 30, 7]);
    expect(linkedAfter([12], 12, 30)).toEqual([12, 30]);
  });

  it("stays when it has the new one, or not the old one", () => {
    expect(linkedAfter([30, 12], 12, 30)).toBeNull();
    expect(linkedAfter([7], 12, 30)).toBeNull();
    expect(linkedAfter(undefined, 12, 30)).toBeNull();
  });
});
