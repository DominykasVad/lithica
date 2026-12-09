/** A card with its post, and a site that has them, for the tests. */
import { CATEGORIES, POST } from "@/post/fixtures";
import { fakeSite, INFO, type Sent } from "@/test-utils";

const SUMMARY = {
  name: "Mira Vell",
  creator: "Ann Marie",
  spec: "v3",
  format: "charx",
  greetingCount: 3,
  lorebookEntryCount: 25,
};

function entry(i: number, extra: Record<string, unknown> = {}) {
  return {
    keys: [`key${i}`],
    secondaryKeys: [],
    content: `Content of entry ${i}.`,
    enabled: true,
    order: i,
    name: `Entry name ${i}`,
    comment: "",
    constant: false,
    selective: false,
    caseSensitive: null,
    useRegex: null,
    position: null,
    priority: null,
    id: i,
    extensions: {},
    ...extra,
  };
}

export const CARD = {
  postId: 5,
  spec: "v3",
  format: "charx",
  name: "Mira Vell",
  description: "Keeper of the *Gullrock* light.",
  personality: "Dry, patient. Warms slowly to {{user}}.",
  scenario: "",
  firstMessage: "The lamp is already lit.",
  alternateGreetings: [
    "A knock at four in the morning.",
    "",
    "The supply boat is late.",
  ],
  exampleMessages:
    "<START>\n{{user}}: Who are you?\n{{char}}: The keeper.\n<START>\n{{char}}: *She writes.*",
  creatorNotes: 'Made for the contest. <div class="note">Read me</div>',
  systemPrompt: "",
  postHistoryInstructions: "",
  tags: ["fantasy", "slow-burn"],
  creator: "Ann Marie",
  characterVersion: "1.4",
  lorebooks: [{ id: 12, name: "The Gullrock Ledger", entryCount: 25 }],
  lorebook: {
    name: "The Gullrock Ledger",
    description: "",
    scanDepth: 4,
    tokenBudget: 2048,
    recursiveScanning: null,
    extensions: {},
    entries: Array.from({ length: 25 }, (_, i) =>
      entry(i, i === 0 ? { constant: true } : i === 1 ? { enabled: false } : {}),
    ),
  },
};

/** A site with post 5 and its card, and whatever else a test needs. */
export function cardSite({
  card = CARD as unknown,
  summary = SUMMARY as unknown,
  modules = ["cards"],
  post = {},
  info = {},
  relations = [],
  versions,
  routes = {},
}: {
  card?: unknown;
  summary?: unknown;
  modules?: string[];
  /** more of the post, or other values */
  post?: Record<string, unknown>;
  /** more of GET /info, or other values */
  info?: Record<string, unknown>;
  /** incoming typed relations for post 5 */
  relations?: unknown[];
  /** document versions of post 5 (defaults to empty so legacy tab tests stay unchanged) */
  versions?: { results: unknown[]; total?: number };
  /** extra or overriding routes */
  routes?: Record<string, unknown>;
} = {}) {
  const versionResults = versions?.results ?? [];
  const versionTotal = versions?.total ?? versionResults.length;
  return fakeSite({
    "GET /info": { body: { ...INFO, modules, ...info } },
    "GET /post/5": (sent: Sent) => ({
      body: {
        ...POST,
        ...post,
        card: sent.path.includes("card") ? summary : undefined,
      },
    }),
    "GET /post/5/around": { body: { prev: null, next: null } },
    "GET /post/5/typed-relations": { body: { results: relations } },
    "GET /post/5/document-versions": {
      body: {
        query: "",
        offset: 0,
        limit: 100,
        total: versionTotal,
        results: versionResults,
      },
    },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /modules/cards/post/5": { body: card },
    "GET /modules/cards/lorebook/12": {
      body: {
        id: 12,
        spec: "v3",
        name: "The Gullrock Ledger",
        entryCount: CARD.lorebook.entries.length,
        lorebook: CARD.lorebook,
        cardIds: [5],
      },
    },
    "GET /post/12": (sent: Sent) => ({
      body: {
        ...POST,
        id: 12,
        kind: "lorebook",
        type: null,
        mimeType: null,
        contentUrl: null,
        thumbnailUrl: null,
        card: null,
        lorebook: sent.path.includes("lorebook")
          ? { name: "The Gullrock Ledger", entryCount: CARD.lorebook.entries.length }
          : undefined,
      },
    }),
    "GET /post/12/around": { body: { prev: null, next: null } },
    "GET /post/12/document-versions": {
      body: { query: "", offset: 0, limit: 100, total: 0, results: [] },
    },
    "GET /posts": {
      body: {
        query: "id:5 listed:any",
        offset: 0,
        limit: 1,
        total: 1,
        results: [
          {
            id: 5,
            kind: "card",
            type: "charx",
            thumbnailUrl: POST.thumbnailUrl,
            nsfw: false,
            card: summary,
            lorebook: null,
          },
        ],
      },
    },
    ...routes,
  } as never);
}

/** A site with lorebook post 12, its lorebook answer, and optional linked cards. */
export function lorebookSite({
  lorebook = CARD.lorebook as unknown,
  cardIds = [5],
  cards = [
    {
      id: 5,
      kind: "card",
      type: "charx",
      thumbnailUrl: POST.thumbnailUrl,
      nsfw: false,
      card: SUMMARY,
      lorebook: null,
    },
  ] as Record<string, unknown>[],
  post = {},
  info = {},
  modules = ["cards"],
  versions,
  routes = {},
}: {
  lorebook?: unknown;
  cardIds?: number[];
  cards?: Record<string, unknown>[];
  post?: Record<string, unknown>;
  info?: Record<string, unknown>;
  modules?: string[];
  versions?: { results: unknown[]; total?: number };
  routes?: Record<string, unknown>;
} = {}) {
  const book = lorebook as { name?: string; entries?: unknown[] };
  const name = book.name ?? "The Gullrock Ledger";
  const entryCount = book.entries?.length ?? 0;
  const versionResults = versions?.results ?? [];
  const versionTotal = versions?.total ?? versionResults.length;
  return fakeSite({
    "GET /info": { body: { ...INFO, modules, ...info } },
    "GET /post/12": (sent: Sent) => ({
      body: {
        ...POST,
        id: 12,
        kind: "lorebook",
        type: null,
        mimeType: null,
        contentUrl: null,
        thumbnailUrl: null,
        card: null,
        lorebook: sent.path.includes("lorebook") ? { name, entryCount } : undefined,
        ...post,
      },
    }),
    "GET /post/12/around": { body: { prev: null, next: null } },
    "GET /post/12/document-versions": {
      body: {
        query: "",
        offset: 0,
        limit: 100,
        total: versionTotal,
        results: versionResults,
      },
    },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /modules/cards/lorebook/12": {
      body: {
        id: 12,
        spec: "v3",
        name,
        entryCount,
        lorebook,
        cardIds,
      },
    },
    "GET /posts": (sent: Sent) => {
      const params = new URLSearchParams(sent.path.split("?")[1] ?? "");
      const query = params.get("query") ?? "";
      const match = query.match(/id:([\d,]+)/);
      const ids = match ? (match[1]?.split(",").map(Number) ?? []) : [];
      const results = cards.filter((one) => ids.includes(Number(one.id)));
      return {
        body: {
          query,
          offset: 0,
          limit: results.length,
          total: results.length,
          results,
        },
      };
    },
    ...routes,
  } as never);
}
