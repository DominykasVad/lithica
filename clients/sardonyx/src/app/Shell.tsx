import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useMatch,
  useNavigate,
} from "@tanstack/react-router";
import {
  LogIn,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Palette,
  Settings,
  Sun,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/api/errors";
import { useAuth } from "@/auth/AuthProvider";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { postFields, postQuery } from "@/post/queries";
import { infoQuery, useModules } from "./info";
import { Login } from "./Login";
import { useShowNsfw } from "./nsfw";
import { useCanUpload, usePrivileges } from "./privileges";
import {
  availableSections,
  type Section,
  type SectionPath,
  sectionOfPost,
} from "./sections";
import { type Theme, useTheme } from "./theme";

/** How the site is shown: the theme, and whether NSFW posts are shown (settings). */
function DisplayMenu() {
  const { theme, setTheme } = useTheme();
  const [showNsfw, setShowNsfw] = useShowNsfw();
  const Icon =
    theme === "dark"
      ? Moon
      : theme === "dracula"
        ? Palette
        : theme === "light"
          ? Sun
          : Monitor;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Display"
          className={`size-10 shrink-0 md:size-8 ${HEADER_BUTTON}`}
        >
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => setTheme(value as Theme)}
        >
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dracula">Dracula</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">As the system</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={showNsfw}
          onCheckedChange={(checked) => setShowNsfw(checked === true)}
        >
          Show NSFW
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const can = usePrivileges();
  const auth = useAuth();
  const navigate = useNavigate();
  const [failed, setFailed] = useState<unknown>(null);

  const logOut = async () => {
    setFailed(await auth.logOut());
    navigate({ to: "/" });
  };
  return (
    <>
      {auth.user ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* the one part of the header that gives way: a long name is cut short */}
            <Button
              variant="ghost"
              size="sm"
              className={`h-10 min-w-0 shrink md:h-8 ${HEADER_BUTTON}`}
            >
              <UserRound />
              <span className="min-w-0 max-w-48 truncate">{auth.user}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Logged in as {auth.user}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/account">
                <Settings />
                Account
              </Link>
            </DropdownMenuItem>
            {can?.("siteSettings:view") && (
              <DropdownMenuItem asChild>
                <Link to="/admin/settings">
                  <Settings />
                  Site settings
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={logOut}>
              <LogOut />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          asChild
          variant="ghost"
          size="sm"
          className={`h-10 shrink-0 border border-header-foreground/50 md:h-8 ${HEADER_BUTTON}`}
        >
          <Link to="/login">
            <LogIn />
            Log in
          </Link>
        </Button>
      )}
      {failed ? (
        // logged out here although the site could not be told: it says why
        <div className="fixed right-4 bottom-4 flex max-w-sm flex-col items-end gap-2 text-foreground">
          <ApiErrorMessage error={failed} />
          <Button variant="outline" size="sm" onClick={() => setFailed(null)}>
            Close
          </Button>
        </div>
      ) : null}
    </>
  );
}

const HEADER_FOCUS =
  "outline-none focus-visible:border-header-foreground focus-visible:ring-2 focus-visible:ring-header-foreground focus-visible:ring-offset-1 focus-visible:ring-offset-header";

const HEADER_BUTTON = `text-header-foreground hover:bg-header-hover hover:text-header-foreground dark:hover:bg-header-hover data-[state=open]:bg-header-hover data-[state=open]:text-header-foreground ${HEADER_FOCUS}`;

const NAV_LINK = `max-md:hidden h-8 px-2.5 text-sm font-semibold ${HEADER_BUTTON} aria-[current=page]:bg-header-current aria-[current=page]:text-header-current-foreground aria-[current=page]:hover:bg-header-current aria-[current=page]:hover:text-header-current-foreground dark:aria-[current=page]:hover:bg-header-current`;

const NAV_MENU_ITEM =
  "aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground focus:bg-secondary focus:text-secondary-foreground focus:ring-2 focus:ring-ring focus:ring-inset aria-[current=page]:focus:bg-accent aria-[current=page]:focus:text-accent-foreground";

/** Upload, for those who may: the link is not there for anyone else. */
function UploadLink() {
  return useCanUpload() ? (
    <Button asChild variant="ghost" size="sm" className={NAV_LINK}>
      <Link to="/upload" activeProps={{ "aria-current": "page" }}>
        Upload
      </Link>
    </Button>
  ) : null;
}

/** The tags page, for those who may list the tags. */
function useCanListTags(): boolean {
  return usePrivileges()?.("tags:list") ?? false;
}

function TagsLink() {
  return useCanListTags() ? (
    <Button asChild variant="ghost" size="sm" className={NAV_LINK}>
      <Link to="/tags" activeProps={{ "aria-current": "page" }}>
        Tags
      </Link>
    </Button>
  ) : null;
}

/**
 * The current section for `aria-current="page"`: the section whose list is
 * open, or on `/posts/$id` (and its editor) the section of the loaded post's
 * kind.
 */
function useActiveSection(sections: readonly Section[]): SectionPath | null {
  const location = useLocation();
  const modules = useModules();
  const hasCards = modules.includes("cards");
  const postMatch = useMatch({ from: "/posts/$id", shouldThrow: false });
  const editMatch = useMatch({ from: "/posts/$id/edit", shouldThrow: false });
  const postId = Number((postMatch ?? editMatch)?.params.id ?? Number.NaN);
  const validPostId = Number.isSafeInteger(postId) && postId > 0;
  // reads the post cached by PostPage without firing a request of its own
  const post = useQuery({
    ...postQuery(validPostId ? postId : 0, postFields(hasCards)),
    enabled: false,
  });

  const direct = sections.find((section) => section.to === location.pathname);
  if (direct) {
    return direct.to;
  }
  if (validPostId && post.data) {
    return sectionOfPost(post.data, modules).to;
  }
  return null;
}

/** The pages of the navigation, folded into one button below md. */
function NavMenu({
  sections,
  activeSection,
}: {
  sections: readonly Section[];
  activeSection: SectionPath | null;
}) {
  const canUpload = useCanUpload();
  const canListTags = useCanListTags();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Menu"
          className={`size-10 shrink-0 md:hidden ${HEADER_BUTTON}`}
        >
          <Menu />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="flex flex-col gap-0.5">
        <DropdownMenuItem asChild className={NAV_MENU_ITEM}>
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ "aria-current": "page" }}
          >
            Home
          </Link>
        </DropdownMenuItem>
        {sections.map((section) => (
          <DropdownMenuItem key={section.to} asChild className={NAV_MENU_ITEM}>
            <Link
              to={section.to}
              aria-current={activeSection === section.to ? "page" : undefined}
            >
              {section.name}
            </Link>
          </DropdownMenuItem>
        ))}
        {canListTags ? (
          <DropdownMenuItem asChild className={NAV_MENU_ITEM}>
            <Link to="/tags" activeProps={{ "aria-current": "page" }}>
              Tags
            </Link>
          </DropdownMenuItem>
        ) : null}
        {canUpload ? (
          <DropdownMenuItem asChild className={NAV_MENU_ITEM}>
            <Link to="/upload" activeProps={{ "aria-current": "page" }}>
              Upload
            </Link>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const SESSION_ENDED = new ApiError(
  "SessionEnded",
  "You are logged out",
  "The site no longer accepts your login. Log in again to go on.",
  403,
);

/**
 * On a site that shows nothing without logging in (`visibility: login`),
 * whether this visitor is kept out: not logged in. Null while the site
 * has not said.
 */
function useLockedOut(): boolean | null {
  const auth = useAuth();
  const info = useQuery(infoQuery);
  // only until the site first answers: a page asking again after a failure
  // makes the query pending once more, and must not be taken off the page
  if (info.data === undefined && info.errorUpdateCount === 0) {
    return null;
  }
  // a site that did not answer is not taken for a closed one: its pages
  // say what fails
  return info.data?.visibility === "login" && !auth.user;
}

/**
 * What a visitor kept out gets in place of any page: the login form, at
 * /login, and back to the page they asked for once logged in. No page of
 * the app is drawn for them, not even for a moment while the address
 * changes, so none asks the site for anything.
 */
function LockedOut() {
  const location = useLocation();
  // resetting a password needs no login (the site allows it too)
  if (location.pathname.startsWith("/password-reset")) {
    return <Outlet />;
  }
  if (location.pathname !== "/login") {
    return <Navigate to="/login" search={{ redirect: location.href }} replace />;
  }
  const { redirect } = location.search as { redirect?: unknown };
  return <Login redirect={typeof redirect === "string" ? redirect : undefined} />;
}

/** Every page: the header with the name, the navigation and the user, then the page. */
export function Shell() {
  const auth = useAuth();
  const modules = useModules();
  const sections = availableSections(modules);
  const activeSection = useActiveSection(sections);
  const lockedOut = useLockedOut();
  // nothing of a page is drawn (or asked for) before the site has said
  // whether it is closed
  const page = lockedOut === null ? null : lockedOut ? <LockedOut /> : <Outlet />;
  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="border-header-border border-b bg-header text-header-foreground">
        <div className="flex items-center gap-2 px-4 py-1.5 md:gap-3 md:py-1">
          <Link
            to="/"
            className={`flex shrink-0 items-center gap-2 rounded-md font-semibold font-serif text-header-foreground text-xl ${HEADER_FOCUS}`}
          >
            <Logo className="size-6" />
            Sardonyx
          </Link>
          {lockedOut ? (
            <span className="flex-1" />
          ) : (
            <nav aria-label="Main" className="flex flex-1 items-center gap-1 text-sm">
              <NavMenu sections={sections} activeSection={activeSection} />
              <Button asChild variant="ghost" size="sm" className={NAV_LINK}>
                <Link
                  to="/"
                  activeOptions={{ exact: true }}
                  activeProps={{ "aria-current": "page" }}
                >
                  Home
                </Link>
              </Button>
              {sections.map((section) => (
                <Button
                  key={section.to}
                  asChild
                  variant="ghost"
                  size="sm"
                  className={NAV_LINK}
                >
                  <Link
                    to={section.to}
                    aria-current={activeSection === section.to ? "page" : undefined}
                  >
                    {section.name}
                  </Link>
                </Button>
              ))}
              <TagsLink />
              <UploadLink />
            </nav>
          )}
          <DisplayMenu />
          {lockedOut ? null : <UserMenu />}
        </div>
      </header>
      {auth.ended && !auth.user ? (
        <div className="mx-auto max-w-5xl px-4 pt-4">
          <ApiErrorMessage error={SESSION_ENDED} />
        </div>
      ) : null}
      {page}
    </div>
  );
}

export function NotFound() {
  return (
    <main className="mx-auto max-w-5xl p-6">
      <h1 className="font-semibold text-xl">Not found</h1>
      <p className="text-muted-foreground">There is no page here.</p>
    </main>
  );
}
