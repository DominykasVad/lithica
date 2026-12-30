/** For the tests: a lorebook that cards link, and what is written of them, as the site's state. */
import type { Sent } from "@/test-utils";
import type { Json } from "./rawJson";

const error = (status: number, name: string, more = {}) => ({
  status,
  body: { name, title: name, description: `${name}.`, ...more },
});
export const CONFLICT = error(409, "IntegrityError");
export const BROKEN = error(500, "ServerError");

type Answer = { status?: number; body?: unknown };

export const NEW_ID = 30;

/**
 * Post 12 is the lorebook, in version 7. `fail` answers in the place of a
 * request, by "METHOD path", once for each answer; "lost" does what is asked
 * and then fails.
 */
export function separationState({
  book,
  cards = {} as Record<number, number[]>,
  listed = true,
  spec = "card_v3",
  fail = {} as Record<string, (Answer | "lost" | null)[]>,
}: {
  book: Json;
  cards?: Record<number, number[]>;
  listed?: boolean;
  spec?: string;
  fail?: Record<string, (Answer | "lost" | null)[]>;
}) {
  const state = {
    book,
    version: 7,
    cards: Object.fromEntries(
      Object.entries(cards).map(([id, lorebooks]) => [id, { version: 2, lorebooks }]),
    ),
    made: null as Json | null,
    newListed: true,
  };
  const failing =
    (name: string, answer: (sent: Sent) => Answer) =>
    (sent: Sent): Answer => {
      const next = fail[name]?.shift();
      if (next && next !== "lost") {
        return next;
      }
      const usual = answer(sent);
      return next === "lost" ? BROKEN : usual;
    };
  const route = (name: string, answer: (sent: Sent) => Answer) => [
    name,
    failing(name, answer),
  ];
  const routes = Object.fromEntries([
    route("GET /post/12/document", () => ({
      body: {
        kind: "lorebook",
        version: state.version,
        data: { spec, book: state.book },
      },
    })),
    route("PUT /modules/cards/lorebook/12", ({ body }) => {
      const sent = body as { version: number; book: Json };
      if (sent.version !== state.version) {
        return CONFLICT;
      }
      state.book = sent.book;
      state.version += 1;
      return { body: { version: state.version, changed: true } };
    }),
    route("POST /modules/cards/lorebooks", ({ body }) => {
      const sent = (body as { book: Json }).book;
      if (state.made && JSON.stringify(state.made) === JSON.stringify(sent)) {
        return error(400, "PostAlreadyUploadedError", { otherPostId: NEW_ID });
      }
      state.made = sent;
      return {
        body: { post: { id: NEW_ID, version: 1, listed: true }, outcome: "created" },
      };
    }),
    route(`GET /post/${NEW_ID}`, () => ({
      body: { id: NEW_ID, version: state.newListed ? 1 : 2, listed: state.newListed },
    })),
    route(`PUT /post/${NEW_ID}`, () => {
      state.newListed = false;
      return { body: { id: NEW_ID, version: 2, listed: false } };
    }),
    ...Object.keys(cards).flatMap((id) => {
      const card = state.cards[id] as { version: number; lorebooks: number[] };
      return [
        route(`GET /post/${id}/document`, () => ({
          body: {
            kind: "card",
            version: card.version,
            data: { spec: "card_v3", card: {}, lorebooks: card.lorebooks },
          },
        })),
        route(`PUT /modules/cards/post/${id}`, ({ body }) => {
          const sent = body as { version: number; lorebooks: number[] };
          if (sent.version !== card.version) {
            return CONFLICT;
          }
          card.lorebooks = sent.lorebooks;
          card.version += 1;
          return { body: { version: card.version, changed: true } };
        }),
      ];
    }),
  ]) as Record<string, (sent: Sent) => Answer>;
  return { state, routes, listed };
}

/** What was written, in its order: the method and path, and the body. */
export const written = (sent: readonly Sent[]) =>
  sent
    .filter((one) => one.method !== "GET")
    .map((one) => [`${one.method} ${one.path.split("?")[0]}`, one.body]);
