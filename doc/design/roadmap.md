# Roadmap after v0.5.0

Order of the next phases. Steps 1–2 are phases 8–9 of PLAN.md, which holds
their sub-phases and done-when criteria; the later steps become phases when
they are planned.

Done: **Phase 6, server foundations** (released as `v0.4.0`: hashed login
tokens, scoped app tokens, post kinds, typed relations, external IDs, listed
posts, share links, database-backed site settings with feature switches, and
background jobs) and **Phase 7, cards as data** (released as `v0.5.0`:
versioned card and lorebook documents, standalone deduplicated lorebooks,
cards created from data, extracted card images, card-text image archiving,
export, file replacement and original-file deletion).

1. **Phase 8, Sardonyx in sections** (`v0.6.0`) ([0009](decisions/0009-single-user-one-client.md))
   - Library (media, picture-first), Cards and Lorebooks sections in one
     client, sharing login, upload, tags, settings and admin.
   - Settings per account (per page, theme, Show NSFW).
   - Site settings page polish (from the 6.6 review): Save sticky at the
     bottom of the view while there are unsaved changes, and a warning
     before leaving with them; no separator under the last row of a card;
     readable labels for choices and restart settings instead of raw
     values, names and JSON ("not set" for an empty value).
2. **Phase 9, card editor in Sardonyx** (`v0.7.0`) ([0005](decisions/0005-cards-as-data-and-versions.md),
   [0010](decisions/0010-lorebooks-as-their-own-kind.md))
   - Making and editing cards and lorebooks, with an image picker that
     searches the library and inserts the image as Markdown.
3. **Sync** (for the SillyTavern and Lumiverse plugins)
   - A change feed since a cursor for cards, lorebooks and their assets,
     deletions included; version checks on every write (in place from
     phase 7).
4. **Library features** ([0008](decisions/0008-site-settings-and-features.md),
   [0009](decisions/0009-single-user-one-client.md))
   - Pools, favourites, star ratings (1–5 per account), notes on pictures,
     each behind its feature switch.
   - Admin screens: tag categories, implications and suggestions.

Alongside, small:
- Dependabot version updates.
- WebKit in CI when Playwright runs it reliably on Linux.
- Review of "the first account to sign up becomes administrator", now that
  `lithica-admin create-user` exists.
- Sardonyx under a sub-path (`BASE_URL`), listed under "Later" in PLAN.md.
- Per-host User-Agent overrides for downloads (`user_agent_hosts` in the
  server's `config.yaml`, not a site setting, so no Sardonyx UI), once a host
  refuses the default Lithica User-Agent (7.4).
