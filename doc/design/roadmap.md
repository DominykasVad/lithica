# Roadmap after v0.6.0

Order of the next phases. Step 1 is phase 9 of PLAN.md, which holds its
sub-phases and done-when criteria; the later steps become phases when they
are planned.

Done: **Phase 6, server foundations** (released as `v0.4.0`: hashed login
tokens, scoped app tokens, post kinds, typed relations, external IDs, listed
posts, share links, database-backed site settings with feature switches, and
background jobs), **Phase 7, cards as data** (released as `v0.5.0`:
versioned card and lorebook documents, standalone deduplicated lorebooks,
cards created from data, extracted card images, card-text image archiving,
export, file replacement and original-file deletion) and **Phase 8, Sardonyx
in sections** (released as `v0.6.0`: Library, Cards and Lorebooks sections in
one client, new media, card and lorebook pages, and settings per account).

1. **Phase 9, card editor in Sardonyx** (`v0.7.0`) ([0005](decisions/0005-cards-as-data-and-versions.md),
   [0010](decisions/0010-lorebooks-as-their-own-kind.md))
   - Making and editing cards and lorebooks, with an image picker that
     searches the library and inserts the image as Markdown.
2. **Sync** (for the SillyTavern and Lumiverse plugins)
   - A change feed since a cursor for cards, lorebooks and their assets,
     deletions included; version checks on every write (in place from
     phase 7).
3. **Library features** ([0008](decisions/0008-site-settings-and-features.md),
   [0009](decisions/0009-single-user-one-client.md))
   - Pools, favourites, star ratings (1–5 per account), notes on pictures,
     each behind its feature switch.
   - Admin screens: tag categories, implications and suggestions.

Alongside, small:
- Site settings page polish (from the 6.6 review): Save sticky at the
  bottom of the view while there are unsaved changes, and a warning
  before leaving with them; no separator under the last row of a card;
  readable labels for choices and restart settings instead of raw
  values, names and JSON ("not set" for an empty value).
- Dependabot version updates.
- WebKit in CI when Playwright runs it reliably on Linux.
- Review of "the first account to sign up becomes administrator", now that
  `lithica-admin create-user` exists.
- Sardonyx under a sub-path (`BASE_URL`), listed under "Later" in PLAN.md.
- Per-host User-Agent overrides for downloads (`user_agent_hosts` in the
  server's `config.yaml`, not a site setting, so no Sardonyx UI), once a host
  refuses the default Lithica User-Agent (7.4).
