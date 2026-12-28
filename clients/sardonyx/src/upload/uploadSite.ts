/**
 * A site to upload to, for the tests of the upload page and its dialog.
 */
import { fireEvent, screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { fakeSite, INFO, type Sent } from "@/test-utils";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";
export const ACCEPTED = [
  { mime: ["image/jpeg"], extensions: ["jpg", "jpeg", "jpe"] },
  { mime: ["image/png"], extensions: ["png"] },
  { mime: ["application/x-charx"], extensions: ["charx"] },
];
const SITE_INFO = {
  ...INFO,
  maxUploadSize: 1000,
  acceptedTypes: ACCEPTED,
  config: {
    ...INFO.config,
    privileges: { "uploads:create": "regular", "posts:create:identified": "regular" },
  },
};

export const file = (name: string, bytes: Uint8Array | string = "x", type = "") =>
  new File([bytes as BlobPart], name, { type });

/** The tag lookup's answer on a site with these tags, one name each. */
export function lookupOf(existing?: Record<string, number>, nsfwTag = "nsfw") {
  return (sent: Sent) => ({
    body: {
      results: (sent.body as { names: string[] }).names.map((name) => ({
        name,
        sources: [name],
        tag:
          existing && !(name in existing)
            ? null
            : { names: [name], category: "default", usages: existing?.[name] ?? 1 },
        fixed: name === nsfwTag,
      })),
    },
  });
}

/** Press "Upload" in the dialog, whatever it offers. */
export async function uploadAsAsked(user: UserEvent) {
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Upload" }));
}

/** A site where `rank` is logged in as ada; POST /posts as `created` says. */
export function site({
  rank = "regular",
  loggedIn = true,
  modules = ["cards"],
  info = {},
  privileges,
  existing,
  lookup = lookupOf(existing, String(info.nsfwTag ?? "nsfw")),
  created = (sent: Sent) => ({
    body: {
      id:
        40 +
        Number(String((sent.body as { contentToken: string }).contentToken).slice(-1)),
      type: "image",
      thumbnailUrl: "data/x.jpg",
      card: null,
    },
  }),
  routes = {},
}: {
  rank?: string;
  loggedIn?: boolean;
  modules?: string[];
  /** more of GET /info, or other values */
  info?: Record<string, unknown>;
  /** override privileges in GET /info */
  privileges?: Record<string, string>;
  /** the tags it has, with their uses; any tag, unless given */
  existing?: Record<string, number>;
  lookup?: (sent: Sent) => { status?: number; body: unknown };
  created?: (sent: Sent) => { status?: number; body: unknown };
  /** extra routes */
  routes?: Record<string, unknown>;
} = {}) {
  if (loggedIn) {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
  }
  const siteInfo = {
    ...SITE_INFO,
    modules,
    ...info,
    config: {
      ...SITE_INFO.config,
      ...(typeof info.config === "object" && info.config !== null ? info.config : {}),
      ...(privileges
        ? { privileges: { ...SITE_INFO.config.privileges, ...privileges } }
        : {}),
    },
  };
  return fakeSite({
    "GET /info": { body: siteInfo },
    "GET /user/ada": { body: { name: "ada", rank } },
    "GET /posts": { body: { total: 0, results: [] } },
    "POST /posts": created,
    "POST /modules/cards/tag-lookup": lookup,
    ...routes,
  } as never);
}

export async function choose(...files: File[]) {
  const picker = await screen.findByTestId("file-picker");
  fireEvent.change(picker, { target: { files } });
}

export const row = (name: string) => screen.getByRole("listitem", { name });
export const postsSent = (sent: Sent[]) =>
  sent.filter((one) => one.method === "POST" && one.path.startsWith("/posts"));
