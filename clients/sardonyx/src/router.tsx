import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type RouterHistory,
} from "@tanstack/react-router";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Home } from "./app/Home";
import { Login } from "./app/Login";
import { NotFound, Shell } from "./app/Shell";
import { CARDS_SECTION, LIBRARY_SECTION, LOREBOOKS_SECTION } from "./app/sections";
import { Library } from "./library/Library";
import { PostsRedirect } from "./library/PostsRedirect";
import { validateLibrarySearch } from "./library/search";
import {
  type FromCard,
  type GoOn,
  validateEditSearch,
  validatePostSearch,
} from "./post/search";
import { validateTagsSearch } from "./tags/search";

const rootRoute = createRootRoute({
  component: Shell,
  notFoundComponent: NotFound,
  // what a page throws is shown as any failure is, not as a blank page
  errorComponent: ({ error }) => (
    <main className="mx-auto max-w-5xl p-6">
      <ApiErrorMessage error={error} />
    </main>
  ),
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Home,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  // where to go once logged in: a path of this app, checked where it is used
  validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
    typeof search.redirect === "string" ? { redirect: search.redirect } : {},
  component: function LoginPage() {
    const { redirect } = loginRoute.useSearch();
    return <Login redirect={redirect} />;
  },
});

const startResetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/password-reset",
  component: lazyRouteComponent(() => import("./account/PasswordReset"), "StartReset"),
});

// the link of the mail: its token is taken off the address at once
const resetLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/password-reset/$nameToken",
  component: lazyRouteComponent(() => import("./account/PasswordReset"), "ResetLink"),
});

const confirmResetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/password-reset/confirm",
  component: lazyRouteComponent(
    () => import("./account/PasswordReset"),
    "ConfirmReset",
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/settings",
  component: lazyRouteComponent(() => import("./admin/SiteSettings"), "SiteSettings"),
});

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  component: lazyRouteComponent(() => import("./account/AccountPage"), "AccountPage"),
});

export const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/library",
  validateSearch: validateLibrarySearch,
  component: function LibraryPage() {
    const search = libraryRoute.useSearch();
    return (
      <Library key={LIBRARY_SECTION.to} section={LIBRARY_SECTION} search={search} />
    );
  },
});

export const cardsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cards",
  validateSearch: validateLibrarySearch,
  component: function CardsPage() {
    const search = cardsRoute.useSearch();
    return <Library key={CARDS_SECTION.to} section={CARDS_SECTION} search={search} />;
  },
});

export const lorebooksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lorebooks",
  validateSearch: validateLibrarySearch,
  component: function LorebooksPage() {
    const search = lorebooksRoute.useSearch();
    return (
      <Library key={LOREBOOKS_SECTION.to} section={LOREBOOKS_SECTION} search={search} />
    );
  },
});

export const postsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/posts",
  validateSearch: validateLibrarySearch,
  component: function PostsRedirectPage() {
    const search = postsRoute.useSearch();
    return <PostsRedirect search={search} />;
  },
});

export const postRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/posts/$id",
  validateSearch: validatePostSearch,
  // the post page brings the Markdown renderer: loaded when first opened,
  // not with the app
  component: lazyRouteComponent(() => import("./post/PostPage"), "PostPage"),
});

export const editPostRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/posts/$id/edit",
  validateSearch: validateEditSearch,
  component: lazyRouteComponent(() => import("./card/EditPage"), "EditPage"),
});

export const uploadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/upload",
  component: lazyRouteComponent(() => import("./upload/UploadPage"), "UploadPage"),
});

export const tagsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tags",
  validateSearch: validateTagsSearch,
  component: lazyRouteComponent(() => import("./tags/TagsPage"), "TagsPage"),
});

export const routeTree = rootRoute.addChildren([
  homeRoute,
  loginRoute,
  startResetRoute,
  resetLinkRoute,
  confirmResetRoute,
  accountRoute,
  settingsRoute,
  libraryRoute,
  cardsRoute,
  lorebooksRoute,
  postsRoute,
  postRoute,
  editPostRoute,
  uploadRoute,
  tagsRoute,
]);

// The search part of a URL as plain `key=value` pairs: `?q=coastal&at=100`.
// The router's default would read `q=123` as a number and write strings
// that look like JSON in quotes.
function parseSearch(search: string): Record<string, unknown> {
  return Object.fromEntries(new URLSearchParams(search));
}

function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== null) {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function makeRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    history,
    basepath: import.meta.env.BASE_URL,
    parseSearch,
    stringifySearch,
    // back to a page goes back to where it was scrolled to
    scrollRestoration: true,
  });
}

export const router = makeRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  // what one page tells the next, in the history entry it makes
  interface HistoryState {
    /** the card page: what the editor has just saved */
    saved?: string;
    /** the card editor: start in the field of tags */
    focusTags?: boolean;
    /** the lorebook editor: the card editor it was opened from */
    fromCard?: FromCard;
    /** the card editor: go on with what was kept, without asking */
    goOn?: GoOn;
  }
}
