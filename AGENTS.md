# AGENTS.md

Rules and facts for any coding agent working in this repository. Read this file
and `PLAN.md` before starting any task. Your ticket says *what* to do (see
"Tickets"), `PLAN.md` holds the goal of the phase and the decisions to respect,
and this file says *how* to work. If they conflict, stop and ask.

## Project

**Lithica** is a self-hosted image board ("booru") engine. It is a hard fork of
[szurubooru](https://github.com/rr-/szurubooru) taken at upstream commit
`10ac850` (2026-07-25). There is no upstream tracking: do not add an upstream
remote, do not cherry-pick, do not open PRs against `rr-/szurubooru`.

- **Engine** (`Lithica`): generic booru — posts, tags, pools, users, comments,
  search, snapshots. Must stay usable as a plain image booru.
- **Modules**: optional features layered on the engine, switched on in config
  (`modules`). The first real one is `cards` (`lithica/modules/cards`,
  character cards). The module system is
  `lithica/registry.py` (what a module can add) and `lithica/func/post_content.py`
  (the embedded-content pipeline); `lithica/tests/fixtures/modules/dummy` is
  the example module to copy.
- The GitHub repo is `DominykasVad/lithica`. Use the new names everywhere in
  code and docs.

Licence is **GPLv3**. Keep `LICENSE.md` and the original copyright/attribution.
Never relicense, never strip headers or credits.

## Current phase

PLAN.md marks the current phase; the phases before it are finished. A
sub-phase is one ticket, one branch and one PR. Anything not in your ticket is
**out of scope**.

## Tickets

Tasks live as tickets on a private Epiq board, reached through the `epiq` MCP
tools. You are given one ticket's reference (like `DHRG3C6`); its description
is your brief. If you were given no ticket, or the `epiq` tools are missing,
stop and ask.

- The board's folder is the path printed by `git config lithica.planning`, run
  in this repository. Pass it as `repoRoot` in every Epiq call.
- This repository is public, the board is not. Never write the board's path,
  or anything from the board that isn't part of your change, into code, a
  commit or a PR. Security problems you find go in a comment on your ticket,
  never in the PR.
- Epiq doesn't sync by itself: call `epiq_sync` before reading and after
  writing.
- Read the comments as well as the description. A later comment by
  `DominykasVad` or `claude/planner` wins over the description.
- Start: assign yourself (`self: true`), move the ticket to "In progress",
  sync.
- Question, or something can't be done as written: add a comment, sync, and
  stop until it is answered.
- Every commit body has the line `Epiq-Ref: <reference>`. Check that it is
  still there after a rebase.
- PR open, or review fixes pushed: add a comment that starts with
  "Solution:", with the PR link and two or three lines, and any deviation from
  the brief. Move the ticket to "Review" and sync. Keep comments short: no
  logs, no tables. The full report goes in the PR description.
- Asked to check a review or its comments: `epiq_sync`, then read the newest
  comments on your ticket; the verdict and the fixes are there. Look at the PR
  on GitHub only if the ticket has no new review, points there, or you were
  asked to.
- Work only with your own ticket. Don't list boards, open, create or close
  other tickets, change a description, or move anything to "Done". Never edit
  Epiq's files or its branch by hand.

## Layout

```
server/
  pyproject.toml, uv.lock, .python-version
  lithica/              engine package (was szurubooru/)
    api/                HTTP layer (FastAPI routers)
    func/               business logic
    model/              SQLAlchemy models
    search/             query language
    migrations/         Alembic
    modules/            optional modules; engine code never imports from here
    registry.py         the module interface and the loaded modules
    tests/
      fixtures/modules/ modules that exist for the tests (the dummy module)
  lithica-admin         admin CLI (was szuru-admin)
clients/
  sardonyx/             the web client (Sardonyx) — MIT; talks to the server
                        only through the HTTP API of doc/openapi.json
doc/
PLAN.md, AGENTS.md, ANALYSIS.md
```

Layering on the server is strict: `api → func → model`. `api` handles HTTP
only (parsing, auth, status codes). Business rules live in `func`. Models
contain no HTTP or request logic.

## Toolchain and commands

Python **3.13**, managed by **uv** only. Each command is written for the
directory in the "Run from" column.

| Task | Run from | Command |
|---|---|---|
| Install / sync env | `server/` | `uv sync` |
| Add dependency | `server/` | `uv add <pkg>` (dev: `uv add --dev <pkg>`) |
| Lint | `server/` | `uv run ruff check .` |
| Format | `server/` | `uv run ruff format .` |
| Type check | `server/` | `uv run pyright` |
| Module boundary | `server/` | `uv run lint-imports` (also part of the test suite) |
| Test database | `server/` | `docker compose -f docker-compose.test.yml up -d` (PostgreSQL 17 on `localhost:5433`) |
| Tests (local) | `server/` | `uv run pytest -n auto` — uses `LITHICA_TEST_DATABASE_URL`, default `postgresql://postgres:postgres@localhost:5433/postgres` |
| New migration | `server/` | `uv run alembic revision --autogenerate -m "<what>"`, then review by hand — needs `database:` and `data_dir:` set in a local `server/config.yaml` (git-ignored) |
| Tests (container) | repo root | `scripts/run-server-tests.sh [path]` |
| Dev stack | repo root | `docker compose -f docker-compose.dev.yml up` — needs a `.env` (copy `doc/example.env`) and a `server/config.yaml` that sets `secret`; the server runs with `MODULES: cards` |

Never use `pip`, `pip install`, `requirements.txt`, `poetry` or `conda`.
`uv.lock` is committed; change it only through `uv add` / `uv remove` /
`uv lock`.

No local PostgreSQL install is needed or wanted — the database always runs in
a container. Everything must work on any host with Docker-compatible tooling
and uv; do not assume a specific OS, CPU architecture or machine.

### Client (`clients/sardonyx/`)

Commands are run from `clients/sardonyx/`.

- **Package manager:** pnpm only, never npm or yarn. `pnpm-lock.yaml` is
  committed. Node **26**, pinned in `engines.node` of `package.json` and in
  `.nvmrc`; pnpm's version is pinned in `packageManager`.
- **Stack:** Vite, React, TypeScript (`strict: true`), TanStack Router,
  TanStack Query, Tailwind CSS v4, shadcn/ui. Kibo UI only when a component
  is actually needed.
- **API access:** types are generated from `../../doc/openapi.json` with
  openapi-typescript, and calls are made with openapi-fetch. Generated files
  are never hand-edited; regenerate them after any change of the server's
  API. No hand-written types for API data.
- **Lint and format:** Biome, one tool for both, as ruff is on the server.
- **Tests:** Vitest and Testing Library for units and components
  (`src/**/*.test.ts(x)`). Playwright (Apache-2.0) for the browser tests
  (`e2e/`), against the e2e stack: the dev stack with
  `docker-compose.e2e.yml` on top (a mail catcher, a second site in
  `nsfw-login`), its own project name, so a dev stack beside it is left
  alone. Their cards are made by `e2e/cards.ts`: nothing third-party is
  committed.

| Task | Run from | Command |
|---|---|---|
| Install | `clients/sardonyx/` | `pnpm install` (CI: `pnpm install --frozen-lockfile`) |
| Dev server | `clients/sardonyx/` | `pnpm dev` — passes `/api` and `/data` to the dev stack's Sardonyx on `localhost:8082`, or to `LITHICA_URL` |
| Build | `clients/sardonyx/` | `pnpm build` |
| Lint | `clients/sardonyx/` | `pnpm lint` |
| Format | `clients/sardonyx/` | `pnpm format` |
| Lint and format check | `clients/sardonyx/` | `pnpm check` (what CI runs) |
| Type check | `clients/sardonyx/` | `pnpm typecheck` |
| Tests | `clients/sardonyx/` | `pnpm test` |
| Browser tests | `clients/sardonyx/` | `e2e/stack.sh up`, then `pnpm e2e` (Chromium, Firefox and WebKit; CI runs the first two; one browser: `pnpm e2e --project chromium`); `e2e/stack.sh down` after. The browsers: `pnpm exec playwright install chromium firefox webkit` |
| Browser test cards | `clients/sardonyx/` | `node e2e/make-fixtures.ts` — writes `e2e/fixtures/cards` |
| Regenerate the API types | `clients/sardonyx/` | `pnpm api:generate` — after every change of `doc/openapi.json` |
| Check the API types | `clients/sardonyx/` | `pnpm api:check` (what CI runs) |
| Image | repo root | `docker build clients/sardonyx`; the dev stack serves it on port 8082 |

TypeScript is held at 6.0: openapi-typescript generates the API types with
TypeScript's compiler API, which TypeScript 7 does not have.

## Definition of done (every task)

1. `ruff check`, `ruff format --check`, `pyright` and the full test suite pass.
2. New or changed behaviour has tests. Do not delete, skip or weaken an
   existing test to make the suite pass; if a test is genuinely wrong, say so
   in the report and explain.
3. If you made a real decision — a choice between alternatives that later
   work must respect — add one line to the **Decision log** in `PLAN.md` (see
   the rules there), in the same commit as the change. Everything else (what
   you did, what you left alone, observations) goes in the commit message
   body.
4. Report, in the PR description: what changed, what you verified and how,
   what you did not verify.
5. Each commit passes the checks on its own. Run the fast checks (lint,
   format, types, the tests the commit touches) before every commit, and
   never commit while a test run is going. Before the first push, run the
   full suite over every commit (`git rebase --exec "<checks>" <base>`) with
   no `server/config.yaml` present: CI has none, and a local one can hide
   missing test settings. Until the first push, a failing commit is fixed
   in place (fixup and autosquash, signing kept); after it, only new
   commits.

Points 1 to 5 are written for the server. For the client the same holds with
the client's tools: lint, format check, typecheck, tests, the API types
check and the build pass. CI runs them in
`.github/workflows/ci-sardonyx.yml`.

## Hard rules

### Scope and decisions
- Working notes, scratch scripts and investigation output go in `scratch/`
  at the repo root (git-ignored; create it if missing). Never commit them and
  never leave such files elsewhere in the tree.
- Branches: phases are milestones split into sub-phases; **one sub-phase =
  one branch (`phase-4.3`) = one PR**. Start the next sub-phase only after the
  previous one is merged into `main`. Never commit directly to `main`; the
  owner merges. Keep commits small inside the branch.
- This repository is a GitHub fork of rr-/szurubooru only for its history. PRs always target
  DominykasVad/lithica `main`; never open a PR, issue or push against rr-/szurubooru,
  and never use GitHub's 'Sync fork'.
- Commit as often as is useful, but push the branch once, when the sub-phase
  is ready for review, and open the PR then. Push again only for review
  fixes. CI runs on pull requests and on `main`, not on a branch that is
  merely pushed. `.github/workflows/ci-general.yml` runs on every pull
  request and checks the workflows themselves, file hygiene (valid YAML,
  JSON and TOML, no merge-conflict markers, final newline, no trailing
  whitespace), that no file over 5 MiB is added, the commits for secrets,
  and the links between the Markdown files. A component's workflow runs
  only when the change touches its paths
  (`.github/workflows/ci-server.yml` for the server,
  `.github/workflows/ci-sardonyx.yml` for the client).
- Do only what your ticket asks. No drive-by refactors, renames or
  reformatting outside it.
- If a task needs a decision that neither the ticket nor PLAN.md covers (a new
  dependency, a schema change not described, an API change, a security
  trade-off), stop and ask. Do not pick silently.
- Mechanical changes (renames, reformatting) go in their own commits, never
  mixed with behaviour changes.
- Fix branches (`fix-*`) add no sections to PLAN.md; a fix
  may add a decision-log line when it makes a real decision.

### API compatibility
- Through phases 0–3 the HTTP API stays **wire-compatible** with
  `doc/API.md`: same paths, methods, parameter names, JSON shapes, error body
  (`name`, `title`, `description`) and status codes.
- The only allowed breaking changes are the ones listed under
  "Intentional API changes" in PLAN.md.
- `doc/openapi.json` is the API contract: compatibility is judged by it and
  by Sardonyx's tests. It is generated from code
  (`uv run python -m lithica.openapi > ../doc/openapi.json`) and CI fails if
  the committed file differs. Never hand-edit it.
- The contract includes the routes and the post fields of **every module in
  `lithica/modules/`**, the routes tagged with their module's name, whatever
  `modules` or `MODULES` say on the machine that generates it. Regenerate it
  after changing a module's routes or post fields too. A module's router sets
  no tags of its own; a module describes its post fields' values in
  `post_field_schemas`.

### Database
- PostgreSQL 17 is the only database tested and shipped, but code must stay
  **database-agnostic**:
  - SQLAlchemy ORM / Core expressions only. No `text()`, no raw SQL strings,
    no `sa.dialects.*` types, no Postgres-only functions — unless listed under
    "Allowed dialect exceptions" in PLAN.md.
  - JSON columns use `sa.JSON().with_variant(JSONB, "postgresql")`.
  - Case-insensitive matching uses `func.lower(col).like(...)`, not `ilike`.
- Migrations: Alembic only. Never edit a migration that has been committed to
  `main`; add a new one. Every migration has a working `downgrade()`.
  Data migrations must be idempotent and batch large tables.
- Timestamps are stored as **naive UTC**. Get "now" only via `util.utcnow()`
  (returns naive UTC). Never call `datetime.utcnow()` or `datetime.now()`
  directly, and do not introduce timezone-aware values into model columns.

### Sessions and concurrency
- `func/` code uses the request-scoped session from `lithica.db`. After phase
  2 the scope is a `ContextVar` set per request, **not** thread-local. Never
  rely on thread identity for request state.
- Endpoints are plain `def` (run in the thread pool), not `async def`, because
  the business layer is synchronous. Do not make an endpoint `async` unless it
  awaits nothing blocking, and say why.
- Background work (upload purge, backfills) creates and closes its own
  session. Never share a session between threads.
- Assume more than one server process may run. Do not add new in-process
  caches or global mutable state.

### Modules (phase 3+)
- The engine must never import from `lithica.modules.*`. Modules register
  themselves through the module registry. `import-linter` enforces this in CI.
- A module may import engine code, never another module.
- A module is the package `lithica/modules/<name>/` with a `registry.Module`
  object named `module`. It adds to the engine and never replaces anything of
  it. New modules, and the files listed under `strict` in `pyproject.toml`,
  are type-checked in pyright's strict mode.
- Everything an extractor reads comes from an uploaded file: untrusted. A
  failing extractor or hook must never fail an upload (the pipeline catches
  it), and payloads are never logged. The one way an extractor refuses an
  upload is on purpose, by raising `registry.FileRejected`, for content that
  cannot be stored and must not go missing silently.
- A payload may be 1 MiB of JSON unless its kind asks for more
  (`ContentKind.max_payload_size`, at most 32 MiB).
- A module's file types (`registry.FileType`) are asked only about files the
  engine itself does not know. A detector refuses a file of its type by
  raising `registry.FileRejected` with a message for the uploader; anything
  else it raises counts as "not mine". The stored file is the upload, byte
  for byte. A MIME type is at most 32 characters (the column's size).
- Module tables are created by normal Alembic migrations regardless of
  whether the module is enabled; the config switch only enables behaviour.
- Module models live in `lithica/modules/<name>/model.py` on `model.Base`;
  table names start with `<name>_`. Their migrations live in the engine's
  migrations folder. They may reference engine tables with CASCADE or SET
  NULL deletion; engine tables never reference them and engine code never
  reads them.

### Security
- Never commit `config.yaml`, `.env`, secrets, tokens or real user data.
- The server must refuse to start with the default `secret`.
- Treat all uploaded content — including metadata embedded in files (PNG text
  chunks, EXIF, video metadata) — as untrusted. Never execute it, never
  render it as HTML server-side, never pass it to a shell. Subprocess calls
  (`ffmpeg`, `yt-dlp`) use argument lists, never `shell=True`.
- Use `secrets` for tokens and `hmac.compare_digest` for comparisons.
- Do not log passwords, tokens, reset links or request bodies.

### Client (`clients/sardonyx/`)
- Never render content from the server as raw HTML: no
  `dangerouslySetInnerHTML`. Card text and other user text is shown as plain
  text, or as Markdown through react-markdown with rehype-sanitize and
  without a raw-HTML plugin. The one exception is Styled mode: a card's
  HTML and CSS as written, inside the sandboxed frame
  (`public/frame/card-text.html`), never in the app's page.
- Nothing from card data (icons, links, assets) is fetched by the app
  itself; the app uses only the URLs the API gives for posts and
  thumbnails. In Styled mode, a card's images and fonts load only inside
  the sandboxed frame, only from https, and only after the viewer asked,
  for that card. Card HTML never runs script and never reaches the app's
  page, session or storage.
- The client learns what a site offers from `GET /info` (`modules`). Card UI
  is shown only when `cards` is listed. No build-time feature flags.
- Branding (the name "Sardonyx", colours, logo) lives in the client, not in
  the server's configuration.
- Authentication: the client logs in with a user token, not by keeping the
  password. The token is kept in memory and in the tab's `sessionStorage`
  (a reload keeps it, a new tab does not); only when the user chooses
  "remember me" is it written to `localStorage` instead, for the next visit.
- The definition of done is the server's, with the client's tools (see
  there).

### Licences
- The repository is GPLv3; `clients/sardonyx/` alone is MIT (see
  `LICENSING.md`). This is the one exception to "Licence is GPLv3" above, and
  it is not a relicensing: the folder holds new code only.
- Nothing from szurubooru's client (upstream, or this repository's history:
  code, templates, styles, assets, build scripts) may be copied or adapted
  into `clients/`, which is MIT (decision 0012). Reading it to understand
  how the API behaves is allowed.
- Do not add copyleft-licensed code or dependencies (GPL, AGPL) to
  `clients/sardonyx/`; LGPL is allowed only as an unmodified dependency.

### Style
- ruff defaults as configured in `pyproject.toml`, line length 88.
- Type-annotate all new and changed code. Do not add `# type: ignore` or
  `Any` to silence pyright without a comment saying why.
- No `print()` in server code; use `logging.getLogger(__name__)`.
- Commit messages: `<area>: <imperative summary>` where area is `server`,
  `client`, `ci`, `docker`, `doc`, or a module name. Body explains *why*.

## Design decisions

Larger decisions that shape several phases live in
[doc/design/decisions/](doc/design/decisions/), numbered; the order of the
coming phases is in [doc/design/roadmap.md](doc/design/roadmap.md).
- Read the decisions a task touches before planning it. PLAN.md links them
  per phase.
- Never rewrite an accepted decision. A change is a new decision that
  supersedes it; mark the old one "Superseded by NNNN".
- The roadmap may change freely.
- Small, implementation-level decisions stay in PLAN.md's sections.

## Design reference

`clients/sardonyx/docs/design/` holds the Sardonyx design canvas as source
files, one per board; its `README.md` says which is which. Read them as
source; they do not render without the canvas runtime, which is not in the
repo.

The design is a direction, not a spec:
- Follow its layout, hierarchy, type and colour roles.
- Build with our components and tokens; never copy its markup or inline
  styles.
- Where it disagrees with PLAN.md or a brief, the plan and brief win. Say so
  in the PR.
- Never edit these files. A newer design replaces them all.

## Reference

- `PLAN.md` — phases, their goals and done-when criteria, decisions.
- `ANALYSIS.md` — snapshot analysis of the codebase at the fork point. Local only (git-ignored); may be absent in a fresh clone.
- `doc/openapi.json` — the API contract (generated; see "API compatibility").
- `doc/API.md` — how the API works: authentication, uploads, errors, resources, search syntax.
- `server/config.yaml.dist` — all settings and the privilege matrix.
