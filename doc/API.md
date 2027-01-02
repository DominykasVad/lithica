# Lithica API

This document explains how the API works: authentication, uploads, errors,
field selection, versioning, what the resources mean and how to search.

The reference of every endpoint, with its parameters and responses, is the
OpenAPI document [`openapi.json`](openapi.json). It is generated from the
server's code and kept in step with it by CI. A running server can show it
as interactive documentation at `docs` (Swagger UI) and `redoc`, next to the
API itself, when `api_docs` is enabled in the server's config; the
development image enables it.

Depending on the deployment, the API's URLs are relative to some base path;
with the client image in front, that is `/api/`.

# Table of contents

1. [General rules](#general-rules)

   - [Authentication](#authentication)
   - [Visibility](#visibility)
   - [Signed file links](#signed-file-links)
   - [User token authentication](#user-token-authentication)
   - [App tokens](#app-tokens)
   - [No redirects](#no-redirects)
   - [Password reset](#password-reset)
   - [Settings per account](#settings-per-account)
   - [Basic requests](#basic-requests)
   - [File uploads](#file-uploads)
   - [Error handling](#error-handling)
   - [Field selecting](#field-selecting)
   - [Versioning](#versioning)
   - [Modules](#modules)
   - [Webhooks](#webhooks)
2. [Resources](#resources)

   - [User](#user)
   - [Micro user](#micro-user)
   - [User token](#user-token)
   - [App token](#app-token)
   - [Tag category](#tag-category)
   - [Tag](#tag)
   - [Micro tag](#micro-tag)
   - [Post](#post)
   - [Extracted content](#extracted-content)
   - [Documents](#documents)
   - [Micro post](#micro-post)
   - [Note](#note)
   - [Pool category](#pool-category)
   - [Pool](#pool)
   - [Micro pool](#micro-pool)
   - [Comment](#comment)
   - [Snapshot](#snapshot)
   - [Unpaged search result](#unpaged-search-result)
   - [Paged search result](#paged-search-result)
   - [Image search result](#image-search-result)
3. [Search](#search)

   - [Tag search](#tag-search)
   - [Post search](#post-search)
   - [Pool search](#pool-search)
   - [Comment search](#comment-search)
   - [User search](#user-search)
   - [Snapshot search](#snapshot-search)

# General rules

## Authentication

Authentication is achieved by means of [basic HTTP
auth](https://en.wikipedia.org/wiki/Basic_access_authentication) or through the
use of [user token authentication](#user-token-authentication). For this
reason, it is recommended to connect through HTTPS. There are no sessions, so
every privileged request must be authenticated. Available privileges depend on
the user's rank. The way how rank translates to privileges is defined in the
server's configuration.

A malformed `Authorization` header is refused with 400 `ValidationError`; the
error does not repeat the header.

It is recommended to add `?bump-login` GET parameter to the first request in a
client "session" (where the definition of a session is up to the client), so
that the user's last login time is kept up to date.

## Visibility

What a visitor who is not logged in may see is the site's `visibility`
setting, which `GET /info` reports as `visibility`, with the NSFW tag's name
as `nsfwTag`:

- `open` (the default): as the privileges of the anonymous rank say.
- `nsfw-login`: the posts that carry the NSFW tag (any of its names), or a
  tag that implies it, directly or through other tags, do not exist for
  anonymous users. Searches and their totals leave them out, a request for
  one by its id answers as for a post that is not there (404,
  `PostNotFoundError`), and the same holds for its card, its comments, its
  snapshots, its place in pools and its featuring; ids of such posts are
  left out of snapshot data. Uploading a file such a post already has is
  refused with `PostAlreadyUploadedError` without `otherPostId` and
  `otherPostUrl`. Tag siblings and their occurrences come from the posts
  an anonymous user may see only (a tag found only on hidden posts is not
  named), a post's `relationCount` counts the relations it lists (and so
  do the search token `relation-count:` and sorting by it), and a
  pool's `postCount` leaves those posts out, as its `posts` do. Other
  numbers are not adjusted, on purpose: tag usages and a user's upload,
  favourite and comment counts still count those posts (never their ids,
  addresses or files). Logged-in users see what their privileges allow,
  as always.
- `login`: an anonymous user has no privileges at all, and every request
  of one is refused with 403 `AuthError` before the route does anything,
  except `GET /info` and password reset. Logging in (`POST
  /user-token/{name}` with the password) is a request of that user, not of
  the anonymous one. Signing up is closed too: creating an account is a
  privilege of the anonymous rank.

`nsfwHidesNames` (the `nsfw_hide_names` setting, false by default) asks
clients to hide the name and creator of a NSFW post's card, as they hide
its picture and text, from a viewer who has not chosen to see NSFW posts.
It is a hint for clients only: the API gives the names either way.

## Signed file links

A site may sign the addresses of its post files and thumbnails
(`file_link_secret` in its config). Every `contentUrl` and `thumbnailUrl`
the server gives out then ends with `?e=<expiry>&s=<signature>`, and the web
server in front serves the file only to such an address (403 otherwise):

    signature = base64url, without padding, of md5("<expiry><path> <secret>")

where `<path>` is the file's path under the data directory
(`/posts/5_0123456789abcdef.png`) and `<expiry>` the start of the day after
tomorrow, UTC, in seconds since the epoch. An address is therefore the same
for a whole day and valid for 24 to 48 hours; a client asks the API again
for a newer one. Avatars are not signed. This is nginx's `secure_link_md5`;
the client image checks it when it is given the same secret.

## User token authentication

User token authentication works similarly to [basic HTTP
auth](https://en.wikipedia.org/wiki/Basic_access_authentication). Because it
operates similarly to ***basic HTTP auth*** it is still recommended to connect
through HTTPS. The authorization header uses the type of `Token` and the
username and token are encoded as Base64 and sent as the second parameter.

Example header for user1:token-is-more-secure
```
Authorization: Token dXNlcjE6dG9rZW4taXMtbW9yZS1zZWN1cmU=
```

The benefit of token authentication is that beyond the initial login to acquire
the first token, there is no need to transmit the user password in plaintext
via basic auth. Additionally tokens can be revoked at anytime allowing a
cleaner interface for isolating clients from user credentials.

A login token is made with `POST /user-token/{name}` (authenticated with the
password). Its value, `token`, is in that response and **nowhere else**: the
server keeps only a hash of it, so no list, update or `fields` selection
shows it again (`token` is `null` there). A client keeps the value and the
token's `id` together. A value is opaque text; a client must not assume a
format (tokens made before version 0.4.0 are UUIDs, newer ones are not).

From then on the token is named by its `id`, never by its value: `PUT` and
`DELETE /user-token/{name}/{id}`. A value in that place of the path names no
token (`PUT` answers 404 `UserTokenNotFoundError`, `DELETE` deletes nothing).
To log out, a client deletes its token by id; `DELETE` answers `{}` also for
a token that is already gone.

## App tokens

An app token is a token a user makes for another application (an
integration, a plugin), with `POST /app-token/{name}`. It carries a name and
a set of **rights**, and is sent exactly as a login token is:
`Authorization: Token base64(user-name:value)`. Its value starts with
`lithica_app_`; like a login token's, it is shown once, in the response that
made it, and only a hash is stored.

A right is a name for a fixed list of privileges. `GET /info` lists them in
`appTokenRights`, each with its privileges (named as `config.privileges`
names them): `read` (posts, tags, pools and their categories, which covers
cards and the cards module's routes), `write` (creating posts and editing
their tags, safety, source, content, relations, flags, notes and thumbnail,
creating tags) and `upload` (`POST /uploads`). New versions may add
privileges to a right; a right always means its current list.

A request made with an app token may use a privilege only when

- one of the token's rights lists it, **and**
- the token owner's rank grants it, at the time of the request: a demoted
  owner's tokens lose what the new rank lacks.

Whatever is about accounts or tokens — every privilege under `users:`,
`user_tokens:` or `app_tokens:` — is refused to an app token whatever its
rights and whoever its owner, administrators included. An app token is not
its owner acting on their own account either: it cannot read the account
(`GET /user/{name}` of the owner needs `users:view`, which it never has), and
its owner's email and vote counts are hidden from it as from other users. An
edit made with an app token that names nothing to change (a body with only
`version`) is refused as well, as it would change the resource's version
without any privilege.

Creating an app token needs a name (1 to 128 characters) and at least one
right; an unknown right, or one of whose privileges the owner holds none, is
a `ValidationError`. The rights of a token cannot be changed: make a new
token and revoke the old one. `PUT /app-token/{name}/{id}` changes its name,
`enabled` and `expirationTime`; `DELETE /app-token/{name}/{id}` revokes it at
once. A disabled, expired or revoked app token is `InvalidTokenError`, as a
login token is. `?bump-login` with an app token updates the token's
`lastUsageTime` but never the user's last login time.

## No redirects

Authenticated API routes never answer with a redirect (3xx). A path is
answered as written, with or without the trailing slash. Clients such as
Lumiverse drop the credentials when they follow a redirect, so a redirect
would turn into an anonymous request.

## Password reset

`GET /password-reset/{name}` (a user name or email) mails the account a link
with a random token, which `POST /password-reset/{name}` with that token
exchanges for a new password. The token works once and expires after
`password_reset_token_lifetime`.

The request is answered 200 `{}` whether the account exists, has an email or
not, and whether a mail was sent: nothing in the answer, its status or its
errors tells who has an account on the site. The mail goes out after the
answer. An account gets at most one mail per `password_reset_mail_interval`
(five minutes by default); a request within it sends nothing and the link
already sent keeps working. The one error is the site's own: a site that
cannot send mail answers 500 `MailNotConfiguredError` for any name, and says
so ahead in `canSendMails` of `GET /info`.

The confirmation is refused with one error, 400
`InvalidPasswordResetTokenError` with the same message, whatever was wrong:
a name with no account, an account without an email or no reset pending, a
wrong, used or expired token. A token that works gives the new password.

## Settings per account

Each account can keep small settings on the server (such as client preferences)
so that they follow the user across browsers after login:

- `GET /user/{name}/settings` returns `{"values": {...}}`, with `{}` when the
  account has no stored settings.
- `PUT /user/{name}/settings` with `{"values": {...}}` merges only the named
  keys, removing any key whose value is `null`, and returns the account's full
  `{"values": {...}}`. Every request is all or nothing: one invalid name,
  invalid value, or limit violation refuses the whole update without changing
  anything.

Only the account itself may read or update its settings — never anonymously,
never another user or an administrator, and never with an app token. Anyone
else receives `403 AuthError`, checked before the body is read or the user is
looked up, so existing and missing accounts look identical.

Account settings have no `version` (last write wins per key, and concurrent
updates to different keys do not conflict), and changing them leaves the user's
own `version` and snapshots untouched.

The server does not interpret setting names or values; clients own their names.
The server enforces only shape limits:

- names: 1 to 64 ASCII characters of `a-z`, `A-Z`, `0-9`, `.`, `_`, `-`;
- values: a JSON string of at most 256 characters, a boolean, or a whole number
  of at most 53 bits (`-(2^53 - 1)` to `2^53 - 1`) — no lists, objects or
  fractions, using exact JSON types (`true` is not a number);
- at most 64 settings per account.

Settings persist when the account is renamed and are deleted when the account
is deleted.

## Basic requests

Every request must use `Content-Type: application/json` and `Accept:
application/json`. An exception to this rule are requests that upload files.

## File uploads

Requests that upload files must use `multipart/form-data` encoding. Any request
that bundles user files, must send the request data (which is JSON) as an
additional file with the special name of `metadata` (whereas the actual files
must have names specific to the API that is being used.)

The server accepts requests up to the size set as `max_upload_size` in its
config (1 GiB unless changed). A larger request is refused with status 413
and an error named `RequestTooLargeError`. `GET /info` says the limit, in
bytes, as `maxUploadSize` (`null` if there is none).

`GET /info` also lists the types of file a post can be made from on the
site, as `acceptedTypes`: the engine's, then those of the
[modules](#modules) that are switched on, each as
`{"mime": [<mime-type>, ...], "extensions": [<extension>, ...]}` (the
extension a stored file gets first). Both are hints, for a client to point
out at once a file that would be refused: the server decides by the file's
content, not by its name or the type a browser gives it.

Alternatively, the server can download the files from the Internet on client's
behalf. In that case, the request doesn't need to be specially encoded in any
way. The files, however, should be passed as regular fields appended with a
`Url` suffix. For example, to use `http://example.com/file.jpg` in an API that
accepts a file named `content`, the client should pass
`{"contentUrl":"http://example.com/file.jpg"}` as a part of the JSON message
body. When creating or updating post content using this method, the server can
also be configured to employ [yt-dlp](https://github.com/yt-dlp/yt-dlp) to
download content from popular sites such as youtube, gfycat, etc. Access to
yt-dlp can be configured with the `'uploads:use_downloader'` permission

Only `http` and `https` URLs are downloaded; anything else is a validation
error. The server also refuses to download from addresses that are not public
(loopback, private networks, link-local and the like), at the first request
and at every redirect, unless `allow_private_downloads` is set in the server
config. A refused address, a failed connection and a timeout all give the
same error, so that the answer does not describe the server's network.

Finally, in some cases the user might want to reuse one file between the
requests to save the bandwidth (for example, reverse search + consecutive
upload). In this case one should use temporary file uploads
(`POST /uploads`), and pass the tokens returned by the API as
regular fields appended with a `Token` suffix. For example, to use previously
uploaded data, which was given token `deadbeef`, in an API that accepts a file
named `content`, the client should pass `{"contentToken":"deadbeef"}` as part
of the JSON message body. If the file with the particular token doesn't exist
or it has expired, the server will show an error.

## Error handling

All errors (except for unhandled fatal server errors) send relevant HTTP status
code together with JSON of following structure:

```json5
{
    "name": "Name of the error, e.g. 'PostNotFoundError'",
    "title": "Generic title of error message, e.g. 'Not found'",
    "description": "Detailed description of what went wrong, e.g. 'User `rr-` not found."
}
```

List of possible error names:

- `MissingRequiredFileError`
- `MissingRequiredParameterError`
- `InvalidParameterError` (when trying to pass text when integer is expected etc.)
- `IntegrityError` (race conditions when editing the same resource)
- `SearchError`
- `AuthError`
- `InvalidTokenError` (an `AuthError`: the login token or app token of the
  request does not work, because it is unknown, disabled, expired or
  revoked, or its user does not exist; the client's session is over)
- `InvalidPasswordResetTokenError` (the token of a password reset
  confirmation does not work, or the name has no account; see [Password
  reset](#password-reset))
- `PostNotFoundError`
- `PostAlreadyFeaturedError`
- `PostAlreadyUploadedError`
- `InvalidPostIdError`
- `InvalidPostSafetyError`
- `InvalidPostSourceError`
- `InvalidPostContentError`
- `InvalidPostRelationError`
- `InvalidPostNoteError`
- `InvalidPostFlagError`
- `InvalidFavoriteTargetError`
- `InvalidCommentIdError`
- `CommentNotFoundError`
- `EmptyCommentTextError`
- `InvalidScoreTargetError`
- `InvalidScoreValueError`
- `TagCategoryNotFoundError`
- `TagCategoryAlreadyExistsError`
- `TagCategoryIsInUseError`
- `InvalidTagCategoryNameError`
- `InvalidTagCategoryColorError`
- `TagNotFoundError`
- `TagAlreadyExistsError`
- `TagIsInUseError`
- `InvalidTagNameError`
- `InvalidTagRelationError`
- `InvalidTagCategoryError`
- `InvalidTagDescriptionError`
- `UserNotFoundError`
- `UserAlreadyExistsError`
- `InvalidUserNameError`
- `InvalidEmailError`
- `InvalidPasswordError`
- `InvalidRankError`
- `InvalidAvatarError`
- `ProcessingError` (failed to generate thumbnail or download remote file)
- `ValidationError` (catch all for odd validation errors)


## Field selecting

For performance considerations, sometimes the client might want to choose the
fields the server sends to it in order to improve the query speed. This
customization is available for top-level fields of most of the
[resources](#resources). To choose the fields, the client should pass
`?fields=field1,field2,...` suffix to the query. This works regardless of the
request type (`GET`, `PUT` etc.).

For example, to list posts while getting only their IDs and tags, the client
should send a `GET` query like this:

```
GET /posts/?fields=id,tags
```

A field the resource does not have is a `ValidationError` (400), and the
request is refused before it does anything: nothing is created, changed or
deleted.

## Versioning

To prevent problems with concurrent resource modification, szurubooru
implements optimistic locks using resource versions. Each modifiable resource
has its `version` returned to the client with `GET` requests. At the same time,
each `PUT` and `DELETE` request sent by the client must present the same
`version` field to the server with value as it was given in `GET`.

For example, given `GET /post/1`, the server responds like this:

```
{
    ...,
    "version": 2
}
```

This means the client must then send `{"version": 2}` back too. If the client
fails to do so, the server will reject the request notifying about missing
parameter. If someone has edited the post in the mean time, the server will
reject the request as well, in which case the client is encouraged to notify
the user about the situation. A `PUT` request that names nothing to change
(only `version`) is refused as a `ValidationError` (or `AuthError` with an
app token).


## Modules

A site can switch on optional modules (the `modules` setting of the server).
`GET /info` names the ones that are on, in its `modules` field, so a client
can tell what the site offers before using it.
What a module adds to the API is its own:

- routes under `modules/<name>/`;
- file types the engine does not know, with a post `type` and a `mimeType`
  of their own (see the [post resource](#post)); the `type` search token
  finds them by that type, and `acceptedTypes` of `GET /info` lists them;
- [extracted content](#extracted-content) of the kinds it owns;
- named tokens of the [post search](#post-search);
- extra fields of the [post resource](#post). Some of them are returned
  only when the request names them in `fields`; the module says which.

A module never changes or removes a route, token or field of the engine.

`doc/openapi.json` describes the routes of every module, each under a tag
that is the module's name. A route of a module exists only on a site that
has the module switched on, and is 404 elsewhere: check `modules` of
`GET /info`. With `api_docs` on, the `openapi.json` a site serves has the
routes of that site's modules only.

### The cards module

`cards` makes a post of a character card for AI chat programs: a PNG picture
with the card in a text chunk, or a CHARX file (post `type` `charx`). What it
adds:

- **Tags.** A post gets its card's creator as a tag in the category
  `creator`, and the card's own tags (the first 99) in the default category,
  when the file is uploaded or replaced. `skipAutoTags` leaves out the card's
  own tags, never the creator, the NSFW tag or a tag that implies it.
- **`POST modules/cards/tag-lookup`** (`look_up_card_tags`): which of a card's
  tags the site has, asked before the card is uploaded; with `tags:list`.
  Nothing is created. Send `{"names": [...]}`, tags as cards write them, at
  most 5000 of at most 1000 characters each. The answer is `{"results":
  [...]}`, one entry per different tag, in the order first asked: `name` (as
  the site would write it: lower case, whitespace as `_`), `sources` (the
  different names sent that became this entry), `tag` (the existing tag as a
  [micro tag](#micro-tag), found by any of its names in any case, or `null`)
  and `fixed` (`true` for the NSFW tag, also when it does not exist yet, and
  for every tag that implies it). Two names of one tag are one entry. Names
  the site does not accept as a tag have no entry.
- **Search tokens.** `card-name:<pattern>`, `card-creator:<pattern>`,
  `card-spec:v1|v2|v3`, `card-format:png|charx`, `card-lorebook:yes|no` and
  `card-greetings:<number or range>` find cards. `lorebook-name:<pattern>`
  finds lorebooks. Names are the current ones, in any case. The patterns take
  wildcards (`*`), several values separated by commas, and a leading `-`.
- **Search token `card:<post number>`** finds the posts with a
  [typed relation](#typed-relations-and-external-ids) of any type to that
  card (its pictures), each once; several numbers separated by commas and a
  leading `-` work too. A value that is no number is a search error. Most of
  these pictures are unlisted, and the token keeps the default of `listed:`:
  `card:12 listed:any` finds them all. A card the viewer can't see is like
  one that doesn't exist: `card:` finds nothing, `-card:` leaves nothing out.
- **Post field `card`**, returned only when `fields` names it: `name`,
  `creator`, `spec`, `format`, `avatar` (`{id, thumbnailUrl, contentUrl,
  mimeType, listed}` or `null`), `greetingCount` and `lorebookEntryCount`, or `null`
  for a post without a card.
- **Post field `lorebook`**, returned only when `fields` names it: `name` and
  `entryCount` from `cards_lorebook`, or `null` for a post that is not a
  lorebook or has no row.
- **`GET modules/cards/post/<id>`**: the card read for a viewer, the same
  shape for every version of the format and both kinds of file, from its
  current document. `lorebooks` lists visible linked books in link order as
  `{id, name, entryCount}`. `lorebook` merges those books in that order:
  entries are concatenated, with settings and name from the first visible
  book. `nickname` is empty when missing, and `groupOnlyGreetings` is a list
  like `alternateGreetings`. `characterNote` is SillyTavern's Character's Note
  (`extensions.depth_prompt`) as `{prompt, depth, role}`, or `null` without a
  text; a missing or wrong `depth` is 4, a missing or wrong `role` `system`.
  An unconverted card answers 404 `CardNotFoundError`.
- **`GET modules/cards/lorebook/<post_id>`** (`get_lorebook`): `{id, spec,
  name, entryCount, lorebook, cardIds}`, with the book normalised as in the
  card answer and visible linking card IDs in ascending order. Requires
  `posts:view`; hidden posts and other kinds answer 404 `LorebookNotFoundError`.
- **`PUT modules/cards/post/<post_id>`** (`update_card`): save an edit of a
  converted card by post ID as at most one new document version, with
  `posts:edit:document`. Body fields: required `version` (the current
  **document** version; stale gives 409), optional `card` (the whole raw card,
  as `data.card` of `GET /post/<id>/document`), optional `lorebooks` (the whole
  ordered list of up to 100 distinct lorebook post IDs, each a visible lorebook
  or already linked by the card), optional `avatar` (post ID of a visible media
  post with a file, or `null` for none; also requires
  `posts:edit:typed_relations`), optional `keepOldAvatar` (default `false`,
  only allowed with `avatar`: when `false` the previous avatar loses its
  `avatar-of` relation; when `true` it stays as an alternate; the media post
  is never deleted), and optional `note` (at most 256 characters, default
  `"Edited."`). Naming none of `card`, `lorebooks` or `avatar` is refused
  (`ValidationError`, or `AuthError` with an app token). Sent `card` JSON is
  stored unchanged or refused: embedded base64 data URIs, NUL characters, lone
  surrogates, inline `character_book`, empty/whitespace names, non-cards, and
  changes to `assets` are refused with `ValidationError`, while existing
  `{"embedded": ...}` markers are accepted. Data equal to the current document
  creates no version. When the card's creator changes, the new creator's tag
  is added in the `creator` category (without requiring `tags:create`) and the
  previous creator's tag is removed, bumping the post's version and recording a
  snapshot only when the post's tags actually change; no other tag changes.
  Returns `{post, version, changed}` (`fields=` selects `post`'s fields).
- **`PUT modules/cards/lorebook/<post_id>`** (`update_lorebook`): save an edit
  of a lorebook by post ID as at most one new document version, with
  `posts:edit:document`. Body fields: required `version` (the current document
  version; stale gives 409), required `book` (the whole raw book, as
  `data.book` of `GET /post/<id>/document`), and optional `note` (default
  `"Edited."`). Enforces the same storable-or-refused and no-change rules as
  cards; the book's spec stays unchanged. Returns `{post, version, changed}`
  (`fields=` selects `post`'s fields).
- **Document-driven relations.** Every write of a card document (uploads,
  creating or updating from data, file replacement, editing, replacing archived
  links, and restoring a version) keeps typed relations in sync: the document's
  `avatar` always has an `avatar-of` relation to the card; every visible media
  post referenced in the card's texts as `lithica:post/<id>` that has no typed
  relation to the card yet receives `embedded-in`; and an `embedded-in`
  relation is removed when the previous version referenced the post and the new
  version no longer does, unless the picture belongs to `cards_card_image` (and
  hand-made or imported relations never named by the previous version are left
  alone). Missing, non-media, or over-limit references are skipped without
  failing the write.
- **`GET modules/cards/post/<id>/download`**: the stored file, unchanged, as
  an attachment named after the character. This route answers with the file
  and does not require `Accept: application/json`.

- **`PUT modules/cards/post/<post_id>/file`** (`replace_card_file`): replace
  a converted card's file, with `posts:edit:content`. Send the post's required
  `version` (stale gives 409), optional `keepOldPicture` (default `true`),
  optional `skipAutoTags` (as on [`POST /posts`](#automatic-tags): it stops the
  new file's tags, and tags the post has stay), and `content`, `contentToken`
  or `contentUrl` as on `PUT /post`. URL downloads never use the video
  downloader. The answer is `{post, keptPostId, samePicture}`; `fields=`
  selects the returned post's fields.
  The new file must contain a character card and must differ from the current
  file. An unconverted card gives 404; a missing card, refused file, or
  duplicate gives 400 without changing the post or its stored files.
  The post's version, edit time, snapshot, automatic tags, extracted content,
  signature and thumbnail are updated. Its document gets a version noted
  `File replaced.` unless its data is identical. Version 0 stays. The
  new file's own lorebook, found or created as on upload, takes the place of
  the one that came with the card before; if that one is no longer linked, or
  there was none, it goes first. A book already linked is linked once: in that
  place, or else where it was. A new file without a book takes the old one out
  of the list. All other linked books stay in their order, also those the user
  can't see. More than 100 books afterwards give 400 and change nothing.
  Historical versions keep their previous links. The previous file leaves storage.
  A card without a file may get its first file through this route;
  `keptPostId` is then `null` and the card's main avatar stays.
- **`POST modules/cards/post/<post_id>/file/compare`** (`compare_card_file`):
  the same file inputs, with `posts:edit:content`; no version is needed and
  nothing is written. Returns `{samePixels, similarity, oldPicture,
  newPicture}`. Pixel identity requires both pictures, equal header sizes
  and equal decoded RGBA pixels. An undecodable picture is never identical.
  `similarity` is one minus the pictures' greyscale-signature distance,
  rounded to two decimals in 0–1, or `null` when a picture is absent or
  cannot be signed. Similarity is advice only; it never decides preservation.
- **`POST modules/cards/file-picture`** (`get_card_file_picture`): send only
  `{"contentToken": "..."}` in the body, with `uploads:create`. The token
  never belongs in a URL. Returns the card's picture (below), with the
  detected engine image type; no engine image gives 404. This is a
  non-JSON response, with `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox` and
  `Cache-Control: no-store`.

A card file's own images become unlisted `media` posts with the card's
uploader, safety and NSFW tag (and no other or automatic tags). Visible existing
media is linked unchanged; hidden, retired or non-media matches are skipped.
These images need no privilege beyond uploading the card. The card's
`assets` list selects the embedded images and their roles:

- The `icon` named `main`, or the first icon, is the document's `avatar`.
  Other icons are alternate avatars, related `avatar-of`.
- `emotion` assets are related `expression-of`, labelled by their name through
  the typed relation label rules (trimmed, at most 128 characters, no controls).
  An emotion without a usable name becomes `embedded-in`, without a label.
- Other asset types become `embedded-in`; their usable names are labels too.
- `embeded://` and `embedded://` read CHARX entries through the bounded archive
  reader; `__asset:` reads a PNG asset chunk (in a CHARX, an entry, as a legacy
  form). Base64 `data:` URIs are supported.
  `ccdefault:` is a PNG's own picture and names nothing in CHARX. A PNG without
  an assets list has its own picture as its one main icon.
- Only engine images, animations and videos detected from bytes are accepted.
  At most 200 images are considered, with the main icon first, each at most
  32 MiB decoded. URIs over 1024 characters are skipped. Bad or unavailable
  assets are skipped individually and never fail the card upload.

A card's picture is its declared main icon (the `icon` named `main`, or else
the first icon), from an embedded asset or a `data:` URI, in PNG and CHARX
alike. A PNG whose card names `ccdefault:`, has no assets list or no icon, or
whose declared icon cannot be read (missing, too large, not an engine image)
uses its stripped carrier instead; a CHARX then has no picture. Upload, the
picture route, comparison, replacement and `cards convert` all use this
picture. A PNG whose main icon is an embedded asset gets no media post for its
carrier unless its assets list names `ccdefault:`; the card post's own
thumbnail remains the carrier.

A PNG's stripped carrier is the original file with card and asset `tEXt`, `zTXt` and
`iTXt` chunks removed (`ccv3`, `chara`, and `chara-ext-asset_:` keywords).
Every other chunk, including other text and animation chunks, is byte-identical,
with its original CRC. The uploaded carrier remains untouched.

The main picture is read during upload/import conversion, before document
version 0 is written. Other images are read by a `cards-images` job with
`{postId, checksum}`. It locks the card and skips a later replacement's checksum
or a post that is no longer a card. Retries reuse media and URI mappings.
Jobs resolve existing media with the card uploader's visibility; a deleted or
missing uploader is anonymous. Requests use the requesting user's visibility.
`cards_card_image` maps only the current file's asset URIs to media and relation
types, with each URI's cleaned label, asset type and original zero-based
assets-list position (0 for a PNG without an assets list). `(card_post_id, uri)`
is unique; repeated URIs
keep their first position. These mappings are for later reference resolution
and export, rather than an inventory of all historical image relations.
Two URIs with identical bytes may share one media post while retaining their
own labels here; the engine relation keeps its first label.

`GET modules/cards/post/<id>` also returns `imagesRead` and `images`. Each
visible image, sorted by its original position, is:

```json5
{
  "uri": "embeded://assets/emotion/smile.webp",
  "assetType": "emotion", // null for a PNG picture without an assets list
  "relation": "expression-of",
  "label": "smile",
  "post": {"id": 42, "mimeType": "image/webp", "contentUrl": "...", "thumbnailUrl": "..."}
}
```

Hidden media is omitted. The engine serves media with the type detected from
its bytes, including WebP, GIF and video. The `card` post field is unchanged.
`imagesRead` is true once the current file's images have been processed; a
main-picture-only file finishes in its upload request. `lithica-admin cards
convert` (including `--count`) also covers existing file-backed cards whose
images have not been read. It adds one version noted `Images read from the
file.` only when setting a null avatar; an existing avatar stays and the file's
main icon is an alternate. Cards without files are untouched.

### Archived card images

`GET modules/cards/post/<id>` includes `links`, `references`, `archiveQueued`
and `untrackedLinks`. The card document keeps the author's URLs. Archiving
writes a separate per-card map and does not change its version or duplicate hash.

- `links` lists the first 500 distinct current URLs in order. It includes
  absolute HTTP(S) URLs at most 2048 characters long from Markdown images
  and their reference definitions, HTML `img src`, `img` and `source`
  `srcset`, CSS `url()` in style attributes and blocks, and HTTPS asset
  URIs. Of the extensions, only the text of the Character's Note
  (`extensions.depth_prompt.prompt`) is read. Linked lorebooks, ordinary
  links and bare URLs are excluded. `untrackedLinks` counts the remaining
  distinct URLs.
- Each link gives `url`, `status` (`new`, `archived` or `failed`),
  nullable `reason`, `attempts`, nullable `lastAttemptTime` (UTC), and
  nullable `post` (`id`, `mimeType`, `contentUrl`, `thumbnailUrl`).
  A new link has zero attempts and no attempt time. An archived link
  has a null post for viewers who cannot see the media. Deleting its
  media removes the row. Editing a URL out of the card preserves its
  row so restoring that document version brings the mapping back.
- A failed link gives `failed` for a download refusal, unreachable
  address, timeout or HTTP error, `too-large` above the size limit,
  `not-media` for other file types, or `unavailable` for an unavailable
  duplicate such as a hidden or retired post.
- `references` lists direct `lithica:post/<id>` references found in the
  same image contexts. Each gives `id`, the same nullable `post`
  resource, and `originalUrls`: the sorted addresses this card has on
  record for that post, so a swapped link's address stays known. It is
  empty without one and when the viewer cannot see the post. A direct
  reference is never downloaded.
- Clients resolve both forms to the returned post's file URLs. Clients
  must never fetch an unarchived URL from the card themselves.

`POST modules/cards/post/<id>/archive` (`archive_card_images`) accepts
`{retryFailed}`, which defaults to true, and returns `{queued}`. It
requires `posts:edit:typed_relations` and `uploads:create` (app token
rights `write` and `upload`). The action needs a visible card with a
document and returns false if its job is already queued or running.

An optional `urls`, a list of 1 to 500 addresses, downloads only these and
records them for the card, whether or not its saved text has them. One
address alone is "try again". `retryFailed` keeps its meaning. Each must be
one that `links` could list (an absolute HTTP(S) URL with a host, at most
2048 characters, without surrounding whitespace). Addresses the saved card
does not have also require `posts:edit:document`. Such a request is always
queued, also while another run is going. A picture stays related to the card
even if the draft that named it is thrown away.

The `cards-archive` job resolves existing archives and media as the card
uploader. It checks up to ten due URLs per run and queues a continuation
when more are due. Each URL reuses an existing visible archive where
possible, or downloads through the guarded downloader with a 32 MiB
limit or the site's download limit, whichever is smaller. It accepts
engine images, animations and video. New media is unlisted, inherits the
card's safety and NSFW tag, and records the URL as its source. Media is
related `archived-from` the card. `archiveQueued` stays true until none of
the card's jobs is queued or running.

The cards module declares three runtime site settings. `cards.archive_mode`
starts at `manual`, and may be set to `automatic`. The other settings are
`cards.archive_creators` and `cards.archive_tags`, both lists of strings
initially empty. With automatic mode on, a card queues after conversion,
creation from data, or a new document version (including file replacement
and restore) when its creator or any tag name matches a rule. Comparisons
ignore case, and creator names are trimmed. With both lists empty, nothing
matches. Changing a tag by itself does not queue a job. Automatic runs
only try new URLs.

`GET modules/cards/post/<id>/archived-links/log` (`get_archived_links_log`)
requires `posts:edit:typed_relations` and returns `{links: [{url,
attempts}]}` for every address the card has on record, by URL. It is not
part of the card answer. `attempts` holds the last five, newest first;
addresses tried only before the log existed have none.

- An attempt gives `time` (UTC), `downloader` (`direct`, or `reused` when
  another card's copy was taken), `reason` (null or one of a failed link's
  four) and `steps`.
- A step gives `name`, `result`, `httpStatus` (only for `response`) and
  `milliseconds` since the attempt began (or null). The names are `address`,
  `connection`, `response`, `download`, `content` (the file's type) and
  `saving`; a followed redirect repeats the first three. The results are
  `ok`, `not-allowed`, `no-answer`, `timed-out`, `http-error`,
  `too-many-redirects`, `too-large`, `not-media`, `unavailable` and
  `failed`. The first step that is not `ok` is the last.
- A host that does not resolve and one that is not public both give
  `address` with `not-allowed` and no time, also after a redirect. The log
  does not tell them apart.
- With `allow_private_downloads` on, an attempt that touched a non-public
  address has no steps, and its `reason` is null or `failed`.

`POST modules/cards/post/<id>/image-links` (`read_image_links`) reads the
links in texts that aren't saved, such as an editor's draft, and saves
nothing. It requires `posts:edit:document` and takes `{texts, swap}`: at
most 1000 texts, each read as card text (Markdown, HTML and CSS, never as an
asset URI), and `swap`, which defaults to false. The answer is `{links,
references, untrackedLinks, texts, replaced}`. The first three are those of
the card answer, but for the texts as they were sent, with the states this
card has on record. `texts` has the same number of texts in the same order.
With `swap`, each archived URL whose post the user can see is replaced in
them by `lithica:post/<id>`, as the action below does it in the saved card,
and `replaced` counts the occurrences; without it they come back unchanged.

`POST modules/cards/post/<id>/archived-links/replace` (`replace_archived_links`)
requires `posts:edit:document` and `{version}` with the current **document**
version. An out-of-date version returns 409. For each archived URL in the
current card, the action replaces its image occurrences with
`lithica:post/<id>` when the user can see the archived post. Other text,
including enclosing quotes and titles, is preserved.

The response is `{post, replaced}`, where `fields=` selects the post fields
and `replaced` counts changed URL occurrences. A change creates one version
noted `Archived links replaced with Lithica references.` and updates the
card's duplicate hash. A zero count creates no version. The archived map
stays available for future restores.

Replacing a file selects its new main picture as the avatar. Identical pixels
reuse the old avatar post and its relation, even when PNG bytes differ. For
different pixels, `keepOldPicture` keeps the old file's picture as `avatar-of`
and `gallery-of`; `keptPostId` identifies it. Without that choice its `avatar-of`
relation to this card is removed and its post is deleted only if no typed
relations remain. Hidden, retired and non-media matches are skipped without
exposing their IDs. New media files are removed on rollback; discarded media
file deletion waits for commit and follows `delete_source_files`.
The old file's other image relations remain. Its current-file URI mappings are
replaced, and a new image job handles the new file's remaining images.

Every former carrier file's SHA-1 is retired on its card; keeping a stripped
carrier or an icon never keeps the carrier itself. Retired files remain duplicates at uploads, content edits, alternate
formats, imports (including dry runs), and merges with content. The error
names the post that retired the file; a hidden post gives only the bare
duplicate message. Reverse search's exact match returns the retiring post,
subject to normal visibility. Deleting that post frees the checksum. A post
may take back its own retired file, clearing the retirement. `sha1:` and
`content-checksum:` searches only match current files. Ordinary `PUT /post`
content edits still refuse posts with documents; use the cards route.

The card as its file had it is the post's
[extracted content](#extracted-content), of the kind `card_v1`, `card_v2` or
`card_v3`; it remains unchanged by document edits. Cards and lorebooks have
[document versions](#documents): the engine's document routes list and read
versions, and restore an old version as a new one, against the current
version. For viewers, `GET modules/cards/post/<id>/document-version/<number>`
(`get_card_document_version`) and
`GET modules/cards/lorebook/<id>/document-version/<number>`
(`get_lorebook_document_version`) return a retained version validated into the
current card or lorebook answer's shape (without current-file, archive or
`cardIds` fields); linked lorebooks in a card version show their current
content, omitting deleted or hidden ones. `doc/openapi.json` describes the
module's routes.

### Exporting cards

`POST modules/cards/post/<id>/export` (`export_card`) builds a download from
the card's current document version, with `posts:view`. Unlike JSON routes, it
answers with the built file (`image/png`, `application/x-charx`, or
`application/json`), `Content-Disposition` named after the character,
`X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and
`X-Lithica-Export-Skipped` counting unresolved, hidden, or (for PNG `embedded`
images and references, and JSON `embedded` text references, with no original
web address) library-only images and references.
Errors are JSON.

Body fields (all optional):

- `format`: `png` (default), `charx`, or `json`.
- `spec`: `v3+v2` (default for PNG: `ccv3` and `chara` chunks), `v3` (default
  for CHARX and JSON), or `v2` (PNG and JSON only).
- `images`: `embedded` (default) or `links`.

The card's `tags` are the post's tags, not the card's own list: each tag's first
name with underscores as spaces, in the order of the post's `tags`, without the
creator's tag. The document keeps the card's own list.

Linked lorebooks visible to the caller are embedded in link order; when several
are merged, entry IDs are renumbered `0..n-1` and a note naming the merged
lorebooks is appended to the book's description. Hidden avatars, images,
archived posts and lorebooks are omitted without exposing their IDs. PNG
exports use the card's visible avatar as the picture (re-encoding non-PNG
images and video thumbnails to PNG) and are refused when no visible avatar
exists.

In `embedded` mode, card texts never contain base64 data URIs. CHARX stores
assets at `embeded://assets/<type>/<kind>/<n>.<ext>` and streams each visible
picture named in card texts (whether as `lithica:post/<id>`, an archived web
address, or an `embeded://` / `embedded://` address matching a current-file
image in `images`) into `embeded://assets/other/<kind>/<n>.<ext>` (listed once
per post in `assets` with type `x_lithica_text`, name `<post_id>`, `uri` and
`ext`, even if the post is also the avatar or another asset; stored
`x_lithica_text` entries from `assets` are rebuilt from the texts rather than
carried over, and new archive entry names avoid any unresolved `embeded://` /
`embedded://` address left in a text). PNG holds the card's main picture only
(its `ccdefault:` entry in `assets`) and never writes `chara-ext-asset_:`
chunks; in PNG, outside addresses in `assets` and card texts stay as written
(downloaded or not), visible `lithica:post/<id>` references, resolved
`embeded://` / `embedded://` text addresses and related images (alternate
avatars, expressions) take the first sorted archived address the card has on
record for that post, and entries or text references without one (including
pictures from the card's own file) are left out of `assets` or stay as written
in texts and are counted in `X-Lithica-Export-Skipped`. JSON writes base64 data
URIs for `assets`, and handles card texts as PNG does. Exports that exceed the
module's reader limits (PNG 32 MiB chunk total; CHARX 8 MiB `card.json`, 16 MiB
icon, 1000 entries, 512 MiB unpacked, 100:1 ratio; JSON
`max_base64_upload_size`) are refused.

In `links` mode, `share_links:create` and a configured `domain` are required.
Each linked image (including resolved `embeded://` / `embedded://` text
addresses) reuses the caller's non-expiring share link noted `Card export`, or
creates one (committed before sending the file; refused exports create none).
The PNG's own picture never gets a share link. While `share_links_nsfw` is off,
exporting with links is refused if the card or any linked image is NSFW.

#### Expressions as a ZIP

`GET modules/cards/post/<id>/expressions` (`download_card_expressions`), with
`posts:view`, answers with the card's expressions as an `application/zip`
attachment named `<character's name> expressions.zip`, with the headers of an
export. SillyTavern's "Upload sprite pack (ZIP)" and Lumiverse read it.

- It has the pictures a CHARX export has as `emotion` in `assets`, in that
  order: the ones the caller can see, as they are stored. Videos, and web
  addresses that are not downloaded, are left out and counted in
  `X-Lithica-Export-Skipped`. Hidden pictures are left out and not counted.
- There are no folders. A file's name is the expression in lower case, safe as
  a file name, with the picture's extension: `joy.png`. A dash or a dot in the
  expression becomes `_`, because SillyTavern reads the name only up to there.
  An expression without a letter or a digit is `expression`.
- More pictures with the same name are numbered: `joy.png`, `joy-1.png`,
  `joy-2.png`.
- More than 1000 pictures, or more than 512 MiB of them, are refused. A card
  without any is a 404, `NoExpressionsError`.

### Deleting a card's original file

A converted card's uploaded file can be deleted while keeping the post, its
document history, extracted content, related images, lorebooks, tags, metadata,
favourites and scores. Both routes require the `posts:delete:file` privilege
(default `moderator`; never granted to app tokens).

- **`GET modules/cards/post/<post_id>/file/deletion`**
  (`get_card_file_deletion`): inspects the stored file through the module's
  readers and returns `{format, fileSize, version, confirmName, blockers,
  lost: {cardData, files}}`. `confirmName` is the current document's card name
  with surrounding whitespace removed, or the post ID as text when blank.
  `blockers` contains `"images-not-read"` while the card's images have not yet
  been read from its file, and is empty when deletion is allowed.
  `lost.cardData` counts extra PNG card chunks other than the one Lithica read
  (`0` for CHARX). `lost.files` counts PNG asset chunks and CHARX entries other
  than `card.json` that have no `cards_card_image` row (for example non-image
  files or images skipped over limits); rows pointing at posts hidden from the
  viewer still count as kept and no post IDs are returned.
- **`DELETE modules/cards/post/<post_id>/file`** (`delete_card_file`): deletes
  the original file and returns the updated post resource (`fields=` supported).
  Body `{version, confirmName}`: requires the post's current `version` (stale
  gives 409), all file images read, and `confirmName` matching the preview
  after ignoring surrounding whitespace and applying Unicode NFC normalisation
  on both sides (inner whitespace, case and everything else stay exact). The
  post's file fields become null, `flags`, notes, signature and
  share links are dropped, the file's SHA-1 is retired with reason `deleted`
  for duplicate detection, the post's version and edit time are updated with a
  post snapshot, and the stored files leave disk after commit (following
  `delete_source_files`). The card's document is untouched. Afterwards
  `GET modules/cards/post/<id>/download` answers 404, the card's `format` is
  `null`, and `POST modules/cards/post/<id>/export` keeps working.

## Webhooks

System administrators can choose to configure webhooks to track events.
Webhook URIs can be configured in `config.yaml` (See `config.yaml.dist` for
example). Upon any event, the API will send a `POST` request to the listed
URIs with a [snapshot resource](#snapshot) generated with anonymous user
privileges as the message body, in JSON format.


# Resources

## User
**Description**

A single user.

**Structure**

```json5
{
    "version":           <version>,
    "name":              <name>,
    "email":             <email>,
    "rank":              <rank>,
    "lastLoginTime":     <last-login-time>,
    "creationTime":      <creation-time>,
    "avatarStyle":       <avatar-style>,
    "avatarUrl":         <avatar-url>,
    "commentCount":      <comment-count>,
    "uploadedPostCount": <uploaded-post-count>,
    "likedPostCount":    <liked-post-count>,
    "dislikedPostCount": <disliked-post-count>,
    "favoritePostCount": <favorite-post-count>
}
```

**Field meaning**
- `<version>`: resource version. See [versioning](#versioning).
- `<name>`: the user name.
- `<email>`: the user email. It is available only if the request is
  authenticated by the same user, or the authenticated user can change the
  email. If it's unavailable, the server returns `false`. If the user hasn't
  specified an email, the server returns `null`.
- `<rank>`: the user rank, which effectively affects their privileges.

    Possible values:

    - `"restricted"`: restricted user
    - `"regular"`: regular user
    - `"power"`: power user
    - `"moderator"`: moderator
    - `"administrator"`: administrator

- `<last-login-time>`: the last login time, formatted as per RFC 3339.
- `<creation-time>`: the user registration time, formatted as per RFC 3339.
- `<avatarStyle>`: how to render the user avatar.

    Possible values:

    - `"gravatar"`: the user uses Gravatar.
    - `"manual"`: the user has uploaded a picture manually.

- `<avatarUrl>`: the URL to the avatar.
- `<comment-count>`: number of comments.
- `<uploaded-post-count>`: number of uploaded posts.
- `<liked-post-count>`: nubmer of liked posts. It is available only if the
  request is authenticated by the same user. If it's unavailable, the server
  returns `false`.
- `<disliked-post-count>`: number of disliked posts. It is available only if
  the request is authenticated by the same user. If it's unavailable, the
  server returns `false`.
- `<favorite-post-count>`: number of favorited posts.

## Micro user
**Description**

A [user resource](#user) stripped down to `name` and `avatarUrl` fields.

## User token
**Description**

A single login token.

**Structure**

```json5
{
    "id":             <id>,
    "user":           <user>,
    "token":          <token>,
    "note":           <note>,
    "enabled":        <enabled>,
    "expirationTime": <expiration-time>,
    "version":        <version>,
    "creationTime":   <creation-time>,
    "lastEditTime":   <last-edit-time>,
    "lastUsageTime":  <last-usage-time>
}
```

**Field meaning**
- `<id>`: names the token in `PUT` and `DELETE /user-token/{name}/{id}`.
- `<user>`: micro user. See [micro user](#micro-user).
- `<token>`: the value that authenticates the user: only in the response of
  the `POST` that created the token, `null` everywhere else.
- `<note>`: a note that describes the token.
- `<enabled>`: whether the token is still valid for authentication.
- `<expiration-time>`: time when the token expires. It must include the timezone as per RFC 3339.
- `<version>`: resource version. See [versioning](#versioning).
- `<creation-time>`: time the user token was created, formatted as per RFC 3339.
- `<last-edit-time>`: time the user token was edited, formatted as per RFC 3339.
- `<last-usage-time>`: the last time this token was used during a login involving `?bump-login`, formatted as per RFC 3339.

## App token
**Description**

A token for another application, with a set of rights. See [app
tokens](#app-tokens).

**Structure**

```json5
{
    "id":             <id>,
    "user":           <user>,
    "name":           <name>,
    "rights":         <rights>,
    "token":          <token>,
    "enabled":        <enabled>,
    "expirationTime": <expiration-time>,
    "creationTime":   <creation-time>,
    "lastEditTime":   <last-edit-time>,
    "lastUsageTime":  <last-usage-time>,
    "version":        <version>
}
```

**Field meaning**
- `<id>`: names the token in `PUT` and `DELETE /app-token/{name}/{id}`.
- `<user>`: micro user, the owner. See [micro user](#micro-user).
- `<name>`: what the owner called it, 1 to 128 characters.
- `<rights>`: the names of its rights, as `appTokenRights` of `GET /info`
  lists them. They cannot be changed.
- `<token>`: the value: only in the response of the `POST` that created the
  token, `null` everywhere else.
- `<enabled>`: whether the token works.
- `<expiration-time>`: when it stops working, or `null`; RFC 3339 with a
  timezone.
- `<creation-time>`, `<last-edit-time>`: RFC 3339.
- `<last-usage-time>`: the last request with `?bump-login` made with it, or
  `null`.
- `<version>`: resource version. See [versioning](#versioning).

## Tag category
**Description**

A single tag category. The primary purpose of tag categories is to distinguish
certain tag types (such as characters, media type etc.), which improves user
experience.

**Structure**

```json5
{
    "version": <version>,
    "name":    <name>,
    "color":   <color>,
    "usages":  <usages>,
    "order":   <order>,
    "default": <is-default>
}
```

**Field meaning**

- `<version>`: resource version. See [versioning](#versioning).
- `<name>`: the category name.
- `<color>`: the category color.
- `<usages>`: how many tags is the given category used with.
- `<order>`: the order in which tags with this category are displayed, ascending.
- `<is-default>`: whether the tag category is the default one.

## Tag
**Description**

A single tag. Tags are used to let users search for posts.

**Structure**

```json5
{
    "version":      <version>,
    "names":        <names>,
    "category":     <category>,
    "implications": <implications>,
    "suggestions":  <suggestions>,
    "creationTime": <creation-time>,
    "lastEditTime": <last-edit-time>,
    "usages":       <usage-count>,
    "description":  <description>
}
```

**Field meaning**

- `<version>`: resource version. See [versioning](#versioning).
- `<names>`: a list of tag names (aliases). Tagging a post with any name will
  automatically assign the first name from this list.
- `<category>`: the name of the category the given tag belongs to.
- `<implications>`: a list of implied tags, serialized as [micro
  tag resource](#micro-tag). Implied tags are automatically appended by the web
  client on usage.
- `<suggestions>`: a list of suggested tags, serialized as [micro
  tag resource](#micro-tag). Suggested tags are shown to the user by the web
  client on usage.
- `<creation-time>`: time the tag was created, formatted as per RFC 3339.
- `<last-edit-time>`: time the tag was edited, formatted as per RFC 3339.
- `<usage-count>`: the number of posts the tag was used in.
- `<description>`: the tag description (instructions how to use, history etc.)
  The client should render is as Markdown.

## Micro tag
**Description**

A [tag resource](#tag) stripped down to `names`, `category` and `usages` fields.

## Post
**Description**

One file together with its metadata posted to the site.

**Structure**

```json5
{
    "version":            <version>,
    "id":                 <id>,
    "creationTime":       <creation-time>,
    "lastEditTime":       <last-edit-time>,
    "safety":             <safety>,
    "source":             <source>,
    "kind":               <post-kind>,
    "listed":             <listed>,
    "type":               <type>,
    "checksum":           <checksum>,
    "checksumMD5":        <checksum-MD5>,
    "canvasWidth":        <canvas-width>,
    "canvasHeight":       <canvas-height>,
    "contentUrl":         <content-url>,
    "thumbnailUrl":       <thumbnail-url>,
    "flags":              <flags>,
    "tags":               <tags>,
    "nsfw":               <nsfw>,
    "relations":          <relations>,
    "notes":              <notes>,
    "user":               <user>,
    "score":              <score>,
    "ownScore":           <own-score>,
    "ownFavorite":        <own-favorite>,
    "tagCount":           <tag-count>,
    "favoriteCount":      <favorite-count>,
    "commentCount":       <comment-count>,
    "noteCount":          <note-count>,
    "featureCount":       <feature-count>,
    "relationCount":      <relation-count>,
    "lastFeatureTime":    <last-feature-time>,
    "favoritedBy":        <favorited-by>,
    "hasCustomThumbnail": <has-custom-thumbnail>,
    "mimeType":           <mime-type>,
    "comments": [
        <comment>,
        <comment>,
        <comment>
    ],
    "pools": [
        <pool>,
        <pool>,
        <pool>
    ],
    "contentKinds":       <content-kinds>
}
```

**Field meaning**

- `<version>`: resource version. See [versioning](#versioning).
- `<id>`: the post identifier.
- `<creation-time>`: time the tag was created, formatted as per RFC 3339.
- `<last-edit-time>`: time the tag was edited, formatted as per RFC 3339.
- `<safety>`: whether the post is safe for work.

    Available values:

    - `"safe"`
    - `"sketchy"`
    - `"unsafe"`

- `<source>`: where the post was grabbed form, supplied by the user.
- `<listed>`: boolean, true by default; included in the default fields and post snapshots. See [listed posts](#listed-posts).
- `<post-kind>`: `media` or a module-registered post kind; see [post kinds and content kinds](#post-kinds-and-content-kinds).
- `<type>`: the type of the post.

    Available values:

    - `"image"` - plain image.
    - `"animation"` - animated image (GIF).
    - `"video"` - WEBM video.
    - `"flash"` - Flash animation / game.
    - `"youtube"` - Youtube embed.

    A [module](#modules) may add file types of its own. A post made from
    such a file has a `<type>` the module names (never one of the above),
    no canvas size, and a thumbnail the module takes from the file or the
    placeholder. A client that does not know a type should treat the post
    as a file to download.

- `<checksum>`: the SHA1 file checksum. Used in snapshots to signify changes of the
  post content.
- `<checksum-MD5>`: the MD5 file checksum.
- `<canvas-width>` and `<canvas-height>`: the original width and height of the
  post content, as shown: a picture's or video's rotation is applied. Posts
  uploaded before 0.6.0 may have the stored size, before rotation.
- `<content-url>`: where the post content is located. On a site that signs
  its file links (`file_link_secret`), with `?e=<expiry>&s=<signature>`:
  see [Signed file links](#signed-file-links).
- `<thumbnail-url>`: where the post thumbnail is located; signed as
  `<content-url>` is. It keeps the post's proportions, 600 pixels on the
  shorter side and at most 1200 on the longer by default, and is never
  enlarged (`thumbnails` in the server's config).
- `<flags>`: various flags such as whether the post is looped, represented as
  array of plain strings.
- `<tags>`: list of tags the post is tagged with, serialized as [micro
  tag resource](#micro-tag).
- `<nsfw>`: whether the post carries the site's NSFW tag (`nsfwTag` of
  `GET /info`) or a tag that implies it, directly or through others: the one
  answer the server gives to "is this post NSFW", the same it hides posts by
  (see [Visibility](#visibility)).
- `<relations>`: a list of related posts, serialized as [micro post
  resources](#micro-post). Links to related posts are shown
  to the user by the web client.
- `<notes>`: a list of post annotations, serialized as list of [note
  resources](#note).
- `<user>`: who created the post, serialized as [micro user resource](#micro-user).
- `<score>`: the collective score (+1/-1 rating) of the given post.
- `<own-score>`: the score (+1/-1 rating) of the given post by the
  authenticated user.
- `<own-favorite>`: whether the authenticated user has given post in their
  favorites.
- `<tag-count>`: how many tags the post is tagged with
- `<favorite-count>`: how many users have the post in their favorites
- `<comment-count>`: how many comments are filed under that post
- `<note-count>`: how many notes the post has
- `<feature-count>`: how many times has the post been featured.
- `<relation-count>`: how many posts are related to this post: as many as
  `<relations>` lists.
- `<last-feature-time>`: the last time the post was featured, formatted as per
  RFC 3339.
- `<favorited-by>`: list of users, serialized as [micro user resources](#micro-user),
  in the order they favourited the post (and by user for the same time).
- `<has-custom-thumbnail>`: whether the post uses custom thumbnail.
- `<mime-type>`: subsidiary to `<type>`, used to tell exact content format;
  useful for `<video>` tags for instance.
- `<comment>`: a [comment resource](#comment) for given post.
- `<pool>`: a [micro pool resource](#micro-pool) in which the post is a member of.
- `<content-kinds>`: the kinds of [extracted content](#extracted-content) the
  post has, as a list of strings. Always empty on a site without modules.

### Automatic tags

Modules may add tags to a new post for what they read in its file, and create
those that do not exist. `POST /posts` takes an optional `skipAutoTags`, a list
of at most 1000 tag names that modules shall not add to this post. A tag with
one of these names among its names, in any case, is neither added nor created.
Three things win over the list, and naming them is no error:

- the site's NSFW tag and every tag that implies it;
- tags a module calls fixed, such as the creator of a card;
- `tags` of the same request.

Only the post's tags are affected: the file and what was read from it keep all
of theirs. Without the field, or with an empty list, every tag is added.

## Extracted content
**Description**

Many files carry more than a picture: PNG text chunks, EXIF, the metadata of a
video. The engine itself does not read any of it. The optional
[modules](#modules) of a site do: when a post gets its file, they extract what
they understand, and the site keeps it with the post.

`GET /post/<id>/content` returns it as an [unpaged search
result](#unpaged-search-result) of the following resource. A post can have any
number of them, also several of one kind.

**Structure**

```json5
{
    "kind":          <kind>,
    "schemaVersion": <schema-version>,
    "extractedAt":   <extracted-at>,
    "content":       <content>
}
```

**Field meaning**

- `<kind>`: what the content is, for example `"dummy_v1"`. Every kind belongs
  to one module.
- `<schema-version>`: the version of the kind's format the content was
  extracted with.
- `<extracted-at>`: when it was extracted, formatted as per RFC 3339.
- `<content>`: the content itself. Its shape depends on the kind and is
  documented by the module the kind belongs to.

Content of a kind whose module is switched off is kept, but not returned.

A module can mark fields of its content as private. Those are left out unless
the requester has the `posts:view:content:private` privilege (moderators, by
default).

## Documents

A post may carry one JSON document of a kind registered by an enabled module.
`GET /post/{post_id}/document` reads its current data;
`GET /post/{post_id}/document-versions` lists retained versions newest first,
with `offset` and `limit` (at most 100); and
`GET /post/{post_id}/document-version/{number}` reads one with its data.
Missing documents, unloaded kinds and pruned versions answer 404.

Versions start at 0 and each stores a full compressed copy. Writers supply the
current document version they read; a stale version answers 409 and changes
nothing. `POST /post/{post_id}/document-version/{number}/restore`, with body
`{"version": <current document version>}`, validates the old data and makes a
new version, with the note "Restored from version N.". It requires
`posts:edit:document` (regular by default; included in app-token `write`).
Identical data creates no new version. Document versions are separate from
`post.version`, post snapshots and `lastEditTime`.

The runtime setting `document_versions_kept` defaults to 0, keeping every
version. N keeps version 0 and the last N versions; numbers are never reused,
so pruning leaves gaps. Lowering the setting affects each document at its
next write only, including an identical-data write.

## Micro post
**Description**

A [post resource](#post) stripped down to `id` and `thumbnailUrl` fields.

## Note
**Description**

A text annotation rendered on top of the post.

**Structure**

```json5
{
    "polygon": <list-of-points>,
    "text":    <text>,
}
```

**Field meaning**
- `<list-of-points>`: where to draw the annotation. Each point must have
  coordinates within 0 to 1. For example, `[[0,0],[0,1],[1,1],[1,0]]` will draw
  the annotation on the whole post, whereas `[[0,0],[0,0.5],[0.5,0.5],[0.5,0]]`
  will draw it inside the post's upper left quarter.
- `<text>`: the annotation text. The client should render is as Markdown.

## Pool category
**Description**

A single pool category. The primary purpose of pool categories is to distinguish
certain pool types (such as series, relations etc.), which improves user
experience.

**Structure**

```json5
{
    "version": <version>,
    "name":    <name>,
    "color":   <color>,
    "usages":  <usages>,
    "default": <is-default>
}
```

**Field meaning**

- `<version>`: resource version. See [versioning](#versioning).
- `<name>`: the category name.
- `<color>`: the category color.
- `<usages>`: how many pools is the given category used with.
- `<is-default>`: whether the pool category is the default one.

## Pool
**Description**

An ordered list of posts, with a description and category.

**Structure**

```json5
{
    "version":      <version>,
    "id":           <id>,
    "names":        <names>,
    "category":     <category>,
    "posts":        <suggestions>,
    "creationTime": <creation-time>,
    "lastEditTime": <last-edit-time>,
    "postCount":   <post-count>,
    "description":  <description>
}
```

**Field meaning**

- `<version>`: resource version. See [versioning](#versioning).
- `<id>`: the pool identifier.
- `<names>`: a list of pool names (aliases).
- `<category>`: the name of the category the given pool belongs to.
- `<posts>`: an ordered list of posts, serialized as [micro
  post resource](#micro-post). Posts are ordered by insertion by default.
- `<creation-time>`: time the pool was created, formatted as per RFC 3339.
- `<last-edit-time>`: time the pool was edited, formatted as per RFC 3339.
- `<post-count>`: the number of posts the pool has.
- `<description>`: the pool description (instructions how to use, history etc.)
  The client should render it as Markdown.

## Micro pool
**Description**

A [pool resource](#pool) stripped down to `id`, `names`, `category`,
`description` and `postCount` fields.

## Comment
**Description**

A comment under a post.

**Structure**

```json5
{
    "version":      <version>,
    "id":           <id>,
    "postId":       <post-id>,
    "user":         <author>,
    "text":         <text>,
    "creationTime": <creation-time>,
    "lastEditTime": <last-edit-time>,
    "score":        <score>,
    "ownScore":     <own-score>
}
```

**Field meaning**
- `<version>`: resource version. See [versioning](#versioning).
- `<id>`: the comment identifier.
- `<post-id>`: an id of the post the comment is for.
- `<text>`: the comment content. The client should render is as Markdown.
- `<author>`: a [micro user resource](#micro-user) the comment is created by.
- `<creation-time>`: time the comment was created, formatted as per RFC 3339.
- `<last-edit-time>`: time the comment was edited, formatted as per RFC 3339.
- `<score>`: the collective score (+1/-1 rating) of the given comment.
- `<own-score>`: the score (+1/-1 rating) of the given comment by the
  authenticated user.

## Snapshot
**Description**

A snapshot is a version of a database resource.

**Structure**

```json5
{
    "operation": <operation>,
    "type":      <resource-type>,
    "id":        <resource-id>,
    "user":      <issuer>,
    "data":      <data>,
    "time":      <time>
}
```

**Field meaning**

- `<operation>`: what happened to the resource.

    The value can be either of values below:

    - `"created"` - the resource has been created
    - `"modified"` - the resource has been modified
    - `"deleted"` - the resource has been deleted
    - `"merged"` - the resource has been merged to another resource

- `<resource-type>` and `<resource-id>`: the resource that was changed.

    The values are correlated as per table below:

    | `<resource-type>` | `<resource-id>`                 |
    | ----------------- | ------------------------------- |
    | `"tag"`           | first tag name at given time    |
    | `"tag_category"`  | tag category name at given time |
    | `"post"`          | post ID                         |
    | `"pool"`          | pool ID                         |

- `<issuer>`: a [micro user resource](#micro-user) representing the user who
    has made the change.

- `<data>`: the snapshot data, of which content depends on the `<operation>`.
   More explained later.

- `<time>`: when the snapshot was created (i.e. when the resource was changed),
  formatted as per RFC 3339.

**`<data>` field for creation snapshots**

The value can be either of structures below, depending on
`<resource-type>`:

- Tag category snapshot data (`<resource-type> = "tag_category"`)

    *Example*

    ```json5
    {
        "name":  "character",
        "color": "#FF0000",
        "default": false
    }
    ```

- Tag snapshot data (`<resource-type> = "tag"`)

    *Example*

    ```json5
    {
        "names":        ["tag1", "tag2", "tag3"],
        "category":     "plain",
        "implications": ["imp1", "imp2", "imp3"],
        "suggestions":  ["sug1", "sug2", "sug3"]
    }
    ```

- Post snapshot data (`<resource-type> = "post"`)

    *Example*

    ```json5
    {
        "source": "http://example.com/",
        "safety": "safe",
        "checksum": "deadbeef",
        "tags": ["tag1", "tag2"],
        "relations": [1, 2],
        "notes": [<note1>, <note2>, <note3>],
        "flags": ["loop"],
        "listed": true,
        "featured": false
    }
    ```

    `<note>`s are serialized the same way as [note resources](#note).

**`<data>` field for modification snapshots**

The value is a property-wise recursive diff between previous version of the
resource and its current version. Its structure is a `<dictionary-diff>` of
dictionaries as created by creation snapshots, which is described below.

`<primitive>`: any primitive (number or a string)

`<anything>`: any dictionary, list or primitive

`<dictionary-diff>`:

```json5
{
    "type": "object change",
    "value":
    {
        "property-of-any-type-1":
        {
            "type": "deleted property",
            "value": <anything>
        },
        "property-of-any-type-2":
        {
            "type": "added property",
            "value": <anything>
        },
        "primitive-property":
        {
            "type": "primitive change",
            "old-value": "<primitive>",
            "new-value": "<primitive>"
        },
        "list-property": <list-diff>,
        "dictionary-property": <dictionary-diff>
    }
}
```

`<list-diff>`:

```json5
{
    "type": "list change",
    "removed": [<anything>, <anything>],
    "added": [<anything>, <anything>]
}
```

Example - a diff for a post that has changed source and has one note added.
Note the similarities with the structure of post creation snapshots.

```json5
{
    "type": "object change",
    "value":
    {
        "source":
        {
            "type": "primitive change",
            "old-value": None,
            "new-value": "new source"
        },
        "notes":
        {
            "type": "list change",
            "removed": [],
            "added":
            [
                {"polygon": [[0, 0], [0, 1], [1, 1]], "text": "new note"}
            ]
        }
    }
}
```

Since the snapshot dictionaries structure is pretty immutable, you probably
won't see `added property` or `deleted property` around. This observation holds
true even if the way the snapshots are generated changes - szurubooru stores
just the diffs rather than original snapshots, so it wouldn't be able to
generate a diff against an old version.

**`<data>` field for deletion snapshots**

Same as creation snapshot. In emergencies, it can be used to reconstruct
deleted entities. Please note that this does not constitute as means against
vandalism (it's still possible to cause chaos by mass editing - this should be
dealt with by configuring role privileges in the config) or replace database
backups.

**`<data>` field for merge snapshots**

A tuple containing 2 elements:

- resource type equivalent to `<resource-type>` of the target entity.
- resource ID euivalen to `<resource-id>` of the target entity.


## Unpaged search result
**Description**

A result of search operation that doesn't involve paging.

**Structure**

```json5
{
    "results": [
        <resource>,
        <resource>,
        <resource>
    ]
}
```

**Field meaning**
- `<resource>`: any resource - which exactly depends on the API call. For
  details on this field, check the documentation for given API call.

## Paged search result
**Description**

A result of search operation that involves paging.

**Structure**

```json5
{
    "query":    <query>,  // same as in input
    "offset":   <offset>, // same as in input
    "limit":    <page-size>,
    "total":    <total-count>,
    "results": [
        <resource>,
        <resource>,
        <resource>
    ]
}
```

**Field meaning**
- `<query>`: the query passed in the original request that contains standard
  [search query](#search).
- `<offset>`: the record starting offset, passed in the original request.
- `<page-size>`: number of records on one page.
- `<total-count>`: how many resources were found. To get the page count, divide
  this number by `<page-size>`.
- `<resource>`: any resource - which exactly depends on the API call. For
  details on this field, check the documentation for given API call.


## Image search result
**Description**

A result of reverse image search operation.

**Structure**

```json5
{
    "exactPost": <exact-post>,
    "similarPosts": [
        {
            "distance": <distance>,
            "post": <similar-post>
        },
        {
            "distance": <distance>,
            "post": <similar-post>
        },
        ...
    ]
}
```

**Field meaning**
-  `exact-post`: a [post resource](#post) that is exact byte-to-byte duplicate
   of the input file. May be `null`.
- `<similar-post>`: a [post resource](#post) that isn't exact duplicate, but
   visually resembles the input file. Works only on images and animations, i.e.
   does not work for videos and Flash movies. For non-images and corrupted
   images, this list is empty.
- `<distance>`: distance from the original image (0..1). The lower this value
   is, the more similar the post is.


# Search

Search queries are built of tokens that are separated by spaces. Each token can
be of following form:

| Syntax            | Token type        | Description                                |
| ----------------- | ----------------- | ------------------------------------------ |
| `<value>`         | anonymous tokens  | basic filters                              |
| `<key>:<value>`   | named tokens      | advanced filters                           |
| `sort:<style>`    | sort style tokens | sort the results                           |
| `special:<value>` | special tokens    | filters usually tied to the logged in user |

Entries without a value for a `sort:` column come last in both ascending and
descending order.

Most of anonymous and named tokens support ranged and composite values that
take following form:

| `<value>` | Description                                           |
| --------- | ----------------------------------------------------- |
| `a,b,c`   | will show things that satisfy either `a`, `b` or `c`. |
| `1..`     | will show things that are equal to or greater than 1. |
| `..4`     | will show things that are equal to at most 4.         |
| `1..4`    | will show things that are equal to 1, 2, 3 or 4.      |

Ranged values can be also supplied by appending `-min` or `-max` to the key,
for example like this: `score-min:1`.

Date/time values can be of following form:

- `today`
- `yesterday`
- `<year>`
- `<year>-<month>`
- `<year>-<month>-<day>`

Some fields, such as user names, can take wildcards (`*`).

You can escape special characters such as `:` and `-` by prepending them with a
backslash: `\\`.

**Example**

Searching for posts with following query:

    sea -fav-count:8.. type:swf uploader:Pirate

will show flash files tagged as sea, that were liked by seven people at most,
uploaded by user Pirate.

Searching for posts with `re:zero` will show an error message about unknown
named token.

Searching for posts with `re\:zero` will show posts tagged with `re:zero`.

## Tag search

### Anonymous tokens

Same as `name` token.

### Named tokens

| `<key>`             | Description                               |
| ------------------- | ----------------------------------------- |
| `name`              | having given name (accepts wildcards)     |
| `category`          | having given category (accepts wildcards) |
| `creation-date`     | created at given date                     |
| `creation-time`     | alias of `creation-date`                  |
| `last-edit-date`    | edited at given date                      |
| `last-edit-time`    | alias of `last-edit-date`                 |
| `edit-date`         | alias of `last-edit-date`                 |
| `edit-time`         | alias of `last-edit-date`                 |
| `usages`            | used in given number of posts             |
| `usage-count`       | alias of `usages`                         |
| `post-count`        | alias of `usages`                         |
| `suggestion-count`  | with given number of suggestions          |
| `implication-count` | with given number of implications         |

### Sort style tokens

| `<value>`           | Description                  |
| ------------------- | ---------------------------- |
| `random`            | as random as it can get      |
| `name`              | A to Z                       |
| `category`          | category (A to Z)            |
| `creation-date`     | recently created first       |
| `creation-time`     | alias of `creation-date`     |
| `last-edit-date`    | recently edited first        |
| `last-edit-time`    | alias of `creation-time`     |
| `edit-date`         | alias of `creation-time`     |
| `edit-time`         | alias of `creation-time`     |
| `usages`            | used in most posts first     |
| `usage-count`       | alias of `usages`            |
| `post-count`        | alias of `usages`            |
| `suggestion-count`  | with most suggestions first  |
| `implication-count` | with most implications first |

### Special tokens

None.

## Post search

### Anonymous tokens

Same as `tag` token.

### Named tokens

| `<key>`              | Description                                                                                                                             |
| -------------------- | ----------------------------------------------------------                                                                              |
| `id`                 | having given post number                                                                                                                |
| `tag`                | having given tag (accepts wildcards)                                                                                                    |
| `score`              | having given score                                                                                                                      |
| `uploader`           | uploaded by given user (accepts wildcards)                                                                                              |
| `upload`             | alias of upload                                                                                                                         |
| `submit`             | alias of upload                                                                                                                         |
| `comment`            | commented by given user (accepts wildcards)                                                                                             |
| `fav`                | favorited by given user (accepts wildcards)                                                                                             |
| `pool`               | belonging to the pool with the given ID                                                                                                 |
| `tag-count`          | having given number of tags                                                                                                             |
| `comment-count`      | having given number of comments                                                                                                         |
| `fav-count`          | favorited by given number of users                                                                                                      |
| `note-count`         | having given number of annotations                                                                                                      |
| `note-text`          | having given note text (accepts wildcards)                                                                                              |
| `relation-count`     | having given number of relations                                                                                                        |
| `feature-count`      | having been featured given number of times                                                                                              |
| `kind`               | `media` or a loaded module post kind, such as `card`; negation is supported. |
| `type`               | given type of posts. `<value>` can be either `image`, `animation` (or `animated` or `anim`), `flash` (or `swf`) or `video` (or `webm`), or a type of a module that is switched on. |
| `content-checksum`   | having given SHA1 checksum                                                                                                              |
| `file-size`          | having given file size (in bytes)                                                                                                       |
| `image-width`        | having given image width (where applicable)                                                                                             |
| `image-height`       | having given image height (where applicable)                                                                                            |
| `image-area`         | having given number of pixels (image width * image height)                                                                              |
| `image-aspect-ratio` | having given aspect ratio (image width / image height)                                                                                  |
| `image-ar`           | alias of `image-aspect-ratio`                                                                                                           |
| `width`              | alias of `image-width`                                                                                                                  |
| `height`             | alias of `image-height`                                                                                                                 |
| `area`               | alias of `image-area`                                                                                                                   |
| `ar`                 | alias of `image-aspect-ratio`                                                                                                           |
| `aspect-ratio`       | alias of `image-aspect-ratio`                                                                                                           |
| `creation-date`      | posted at given date                                                                                                                    |
| `creation-time`      | alias of `creation-date`                                                                                                                |
| `date`               | alias of `creation-date`                                                                                                                |
| `time`               | alias of `creation-date`                                                                                                                |
| `last-edit-date`     | edited at given date                                                                                                                    |
| `last-edit-time`     | alias of `last-edit-date`                                                                                                               |
| `edit-date`          | alias of `last-edit-date`                                                                                                               |
| `edit-time`          | alias of `last-edit-date`                                                                                                               |
| `comment-date`       | commented at given date                                                                                                                 |
| `comment-time`       | alias of `comment-date`                                                                                                                 |
| `fav-date`           | last favorited at given date                                                                                                            |
| `fav-time`           | alias of `fav-date`                                                                                                                     |
| `feature-date`       | featured at given date                                                                                                                  |
| `feature-time`       | alias of `feature-time`                                                                                                                 |
| `safety`             | having given safety. `<value>` can be either `safe`, `sketchy` or `unsafe`.                                         |
| `listed`             | `yes`, `no` or `any`. Defaults to `yes`; `-listed:yes` means `listed:no`. |
| `rating`             | alias of `safety`                                                                                                                       |

### Sort style tokens

| `<value>`        | Description                                      |
| ---------------- | ------------------------------------------------ |
| `random`         | as random as it can get                          |
| `id`             | highest to lowest post number                    |
| `score`          | highest scored                                   |
| `tag-count`      | with most tags                                   |
| `comment-count`  | most commented first                             |
| `fav-count`      | loved by most                                    |
| `note-count`     | with most annotations                            |
| `relation-count` | with most relations                              |
| `feature-count`  | most often featured                              |
| `file-size`      | largest files first                              |
| `image-width`    | widest images first                              |
| `image-height`   | tallest images first                             |
| `image-area`     | largest images first                             |
| `width`          | alias of `image-width`                           |
| `height`         | alias of `image-height`                          |
| `area`           | alias of `image-area`                            |
| `creation-date`  | newest to oldest (pretty much same as id)        |
| `creation-time`  | alias of `creation-date`                         |
| `date`           | alias of `creation-date`                         |
| `time`           | alias of `creation-date`                         |
| `last-edit-date` | like creation-date, only looks at last edit time |
| `last-edit-time` | alias of `last-edit-date`                        |
| `edit-date`      | alias of `last-edit-date`                        |
| `edit-time`      | alias of `last-edit-date`                        |
| `comment-date`   | recently commented by anyone                     |
| `comment-time`   | alias of `comment-date`                          |
| `fav-date`       | recently added to favorites by anyone            |
| `fav-time`       | alias of `fav-date`                              |
| `feature-date`   | recently featured                                |
| `feature-time`   | alias of `feature-time`                          |

### Special tokens

| `<value>`    | Description                                                   |
| ------------ | ------------------------------------------------------------- |
| `liked`      | posts liked by currently logged in user                       |
| `disliked`   | posts disliked by currently logged in user                    |
| `fav`        | posts added to favorites by currently logged in user          |
| `tumbleweed` | posts with score of 0, without comments and without favorites |

## Pool search

### Anonymous tokens

Same as `name` token.

### Named tokens

| `<key>`             | Description                               |
| ------------------- | ----------------------------------------- |
| `name`              | having given name (accepts wildcards)     |
| `category`          | having given category (accepts wildcards) |
| `creation-date`     | created at given date                     |
| `creation-time`     | alias of `creation-date`                  |
| `last-edit-date`    | edited at given date                      |
| `last-edit-time`    | alias of `last-edit-date`                 |
| `edit-date`         | alias of `last-edit-date`                 |
| `edit-time`         | alias of `last-edit-date`                 |
| `post-count`        | used in given number of posts             |

### Sort style tokens

| `<value>`           | Description                  |
| ------------------- | ---------------------------- |
| `random`            | as random as it can get      |
| `name`              | A to Z                       |
| `category`          | category (A to Z)            |
| `creation-date`     | recently created first       |
| `creation-time`     | alias of `creation-date`     |
| `last-edit-date`    | recently edited first        |
| `last-edit-time`    | alias of `creation-time`     |
| `edit-date`         | alias of `creation-time`     |
| `edit-time`         | alias of `creation-time`     |
| `post-count`        | used in most posts first     |

### Special tokens

None.

## Comment search

### Anonymous tokens

Same as `text` token.

### Named tokens

| `<key>`          | Description                                    |
| ---------------- | ---------------------------------------------- |
| `id`             | specific comment ID                            |
| `post`           | specific post ID                               |
| `user`           | created by given user (accepts wildcards)      |
| `author`         | alias of `user`                                |
| `text`           | containing given text (accepts wildcards)      |
| `creation-date`  | created at given date                          |
| `creation-time`  | alias of `creation-date`                       |
| `last-edit-date` | whose most recent edit date matches given date |
| `last-edit-time` | alias of `last-edit-date`                      |
| `edit-date`      | alias of `last-edit-date`                      |
| `edit-time`      | alias of `last-edit-date`                      |

### Sort style tokens

| `<value>`        | Description               |
| ---------------- | ------------------------- |
| `random`         | as random as it can get   |
| `user`           | author name, A to Z       |
| `author`         | alias of `user`           |
| `post`           | post ID, newest to oldest |
| `creation-date`  | newest to oldest          |
| `creation-time`  | alias of `creation-date`  |
| `last-edit-date` | recently edited first     |
| `last-edit-time` | alias of `last-edit-date` |
| `edit-date`      | alias of `last-edit-date` |
| `edit-time`      | alias of `last-edit-date` |

### Special tokens

None.

## User search

### Anonymous tokens

Same as `name` token.

### Named tokens

| `<key>`           | Description                                     |
| ----------------- | ----------------------------------------------- |
| `name`            | having given name (accepts wildcards)           |
| `creation-date`   | registered at given date                        |
| `creation-time`   | alias of `creation-date`                        |
| `last-login-date` | whose most recent login date matches given date |
| `last-login-time` | alias of `last-login-date`                      |
| `login-date`      | alias of `last-login-date`                      |
| `login-time`      | alias of `last-login-date`                      |

### Sort style tokens

| `<value>`         | Description                |
| ----------------- | -------------------------- |
| `random`          | as random as it can get    |
| `name`            | A to Z                     |
| `creation-date`   | newest to oldest           |
| `creation-time`   | alias of `creation-date`   |
| `last-login-date` | recently active first      |
| `last-login-time` | alias of `last-login-date` |
| `login-date`      | alias of `last-login-date` |
| `login-time`      | alias of `last-login-date` |

### Special tokens

None.

## Snapshot search

### Anonymous tokens

Not supported.

### Named tokens

| `<key>`           | Description                                                      |
| ----------------- | ---------------------------------------------------------------- |
| `type`            | involving given resource type                                    |
| `id`              | involving given resource id                                      |
| `date`            | created at given date                                            |
| `time`            | alias of `date`                                                  |
| `operation`       | `modified`, `created`, `deleted` or `merged`                     |
| `user`            | name of the user that created given snapshot (accepts wildcards) |

### Sort style tokens

None. The snapshots are always sorted by creation time.

### Special tokens

None.


## Post kinds and content kinds

A **post kind** says what a post is: `media`, or a kind a module registers
(`card` with cards enabled). It is the string field `kind`, included by
default. `GET /info` lists `postKinds`, with `media` first, followed by loaded
modules' post kinds in configuration and declaration order. A stored kind
may belong to a module that is now switched off.

A **content kind** describes an extracted `post_content` row, such as
`card_v1`, `card_v2` or `card_v3`; `contentKinds` lists these. It is distinct
from the post kind. A module declares which of its content kinds support
each post kind. A matching row supports that post kind; only engine file
types (image, animation, video, flash) support `media`. A PNG card supports
both `media` and `card`; a CHARX supports only `card`.

`PUT /post/<id>/kind` takes `{"version": N, "kind": "media"}` and returns
the post, with the usual `fields` selection. It requires `posts:edit:kind`
(default power), which no app-token right grants. Missing `kind` is 400;
stale version is 409. An unknown, disabled or unsupported kind gives 400
`InvalidPostKindError`, naming supported kinds. Hidden posts give 404.
Setting the current kind changes nothing, including version and snapshots.
A change bumps the version and writes a post snapshot; post snapshots
include `kind` from this phase onward.

Post search accepts `kind:media`, `kind:card`, `kind:lorebook` (the kinds the
cards module adds) and negation (`-kind:card`).
Only `media` and loaded post kinds are accepted; other values are search
errors, including kinds of switched-off modules.

Kinds are derived as follows:

1. A new file (upload, post creation, content replacement or admin import)
   derives after extraction: the first supported loaded post kind, else
   `media`. Rows no loaded module owns are ignored.
2. `lithica-admin reextract` derives again only if the set of loaded content
   kinds changed or the current kind is unsupported. Otherwise a PNG card
   manually set to `media` stays so. Failed extraction keeps its kind and
   existing rows.
3. `lithica-admin backfill kinds` derives every post from its current rows,
   in batches without reading files. It undoes hand-set kinds and is meant
   once after upgrading to 0.4.0; `backfill all` leaves kinds out. The migration
   sets all existing posts to `media` without module knowledge.
4. Reextract and backfill keep stored kinds no loaded module registers,
   preserving kinds and content rows of switched-off modules. Startup does
   not warn about kinds awaiting backfill, because hand-set `media` cannot
   be distinguished from a post awaiting derivation.


## Typed relations and external IDs

Typed relations are directed records from one post to another, with a type
and optional label. They are separate from the existing untyped, two-way
relations (`relations`, `relation-count:`, `posts:edit:relations`), which
keep their existing behaviour. Modules register typed relation types;
`GET /info` lists `typedRelationTypes` in module/declaration order, each
`{name, fromKinds, toKinds}` (null kinds means any kind). The engine defines
none. The cards module defines `avatar-of`, `embedded-in`, `archived-from`,
`gallery-of` and `expression-of`, all from `media` to `card`. Kind rules are
checked on creation; changing a post's kind later leaves existing typed
relations alone. No typed relations are created automatically.

- `GET /post/{post_id}/typed-relations?type=<type>&direction=out|in|any`
  needs `posts:view`; direction defaults to `any`, type is optional.
  It returns `{"results": [...]}`, ordered by type, creation time, then id,
  without paging. Each record has `id`, `type`, `label`, `direction`,
  `creationTime`, and `post`: the other post with `id`, `kind`, `type`,
  `mimeType`, `safety`, `nsfw`, `contentUrl`, `thumbnailUrl`. File URLs are
  signed as usual. Direction is `out` from the requested post or `in` to it.
- `POST /typed-relations` takes `{"from": 1, "to": 2, "type": "gallery-of",
  "label": "gallery"}`; label is optional. It returns that shape with the
  destination post and direction `out`.
- `PUT /typed-relation/{id}` requires `{"label": ...}`; null clears the label.
  Only the label can change. `DELETE /typed-relation/{id}` removes the record.
  Both edits return the record (PUT) or `{}` (DELETE).

Create, edit and delete need `posts:edit:typed_relations` (default regular),
which the app-token right `write` includes. Labels are trimmed, at most 128
characters, without control characters; empty becomes null. Unknown or
disabled types, invalid directions, incompatible kinds, self relations and
exceeding 1000 typed relations per post give 400 `InvalidTypedRelationError`.
A duplicate (from, to, type) gives 409 `TypedRelationAlreadyExistsError`.
Missing or hidden posts and typed relations give 404.

External IDs are `(host, id)` pairs. A host names an **installation**, such
as `lumiverse-home` or `chub`, rather than a program. Hosts match
`[a-z0-9][a-z0-9._-]*`, at most 64 characters. IDs are case-sensitive,
1–256 characters, without control characters or leading/trailing whitespace,
stored exactly as supplied. One pair belongs to one post; a post can have
several IDs at the same host. The default post field `externalIds` is a list
of `{host, id}`, sorted by host then ID.

- `PUT /post/{post_id}/external-ids` requires `{"externalIds": [{"host":
  "lumiverse-home", "id": "Character / A:1"}]}` and replaces the whole set;
  an empty list removes all IDs, duplicates collapse to one pair. It needs
  `posts:edit:external_ids` (default regular), included in app-token `write`.
  It returns the post, respecting `fields`. A pair held by another post
  gives 409 `ExternalIdTakenError`, without identifying that post. Invalid
  hosts or IDs give 400 `InvalidExternalIdError`.
- `GET /external-id?host=<host>&id=<id>` finds a post by an exact pair,
  needs `posts:view`, and accepts `fields`. Missing and hidden pairs both
  give 404 `ExternalIdNotFoundError`. IDs are query parameters because they
  can contain `/`, spaces, `:` and other characters; URL-encode them.
- Search token `external-host:<host>` finds posts with at least one ID at
  that installation; negation works. Invalid host names are search errors.
  Exact ID lookup uses the endpoint only: search queries are lower-cased
  and split on whitespace, while IDs are case-sensitive and may contain spaces.

Neither typed relation edits nor external-ID replacement bumps post versions
or creates snapshots; each record retains its creator and creation time.
In `nsfw-login`, anonymous viewers see no typed relation with either end
hidden, and cannot find hidden posts by external-ID lookup or host search.
Logged-in viewers see them subject to their privileges. Hidden IDs still
reserve their unique pair. Deleting either end deletes a typed relation;
deleting a post frees its external IDs. Merging posts moves the source's
typed relations in both directions and external IDs to the target, dropping
typed relations that would become duplicates or self relations.

## Listed posts

A post's `listed` boolean defaults to `true`. **Unlisted is not private**:
anyone who may view a post can still open it by ID, follow a link, or find it
in a pool or typed relation. Visibility rules such as `nsfw-login` apply
independently, including to `listed:any` searches.

`PUT /post/{id}` accepts `{"version": N, "listed": false}` under
`posts:edit:listed` (default `regular`), included in the app-token `write`
right. Like safety edits it verifies the version, bumps it, updates the last
edit time, and records a snapshot. `listed` is not settable on `POST /posts`
in phase 6.4; new posts are listed. Nothing automatically unlists posts in
this phase. Merging keeps the target's own listed value, as with safety.

Post searches (`GET /posts`, their totals, and `GET /post/{id}/around`)
exclude unlisted posts unless the query includes `listed:no` (unlisted only)
or `listed:any` (both). `listed:yes` explicitly selects listed posts.
`-listed:yes` means `listed:no`; `-listed:no` means `listed:yes`.
More than one `listed:` token, `-listed:any`, and values other than
`yes`, `no`, `any` are search errors. The query returned by the API is the
query supplied by the caller; the implicit default is not added to that text.
Other tokens keep the default: for example, `fav:alice listed:any`,
`uploader:alice listed:any`, `pool:12 listed:any`, or (with the cards module)
`card:12 listed:any` includes unlisted
matches, while those searches without `listed:` exclude them.

The listed default applies only to post searches. It does **not** filter:

- `GET /post/{id}` or direct file links;
- pools' post lists or typed-relation listings;
- the featured post (including the featured post in `GET /info`);
- similar-image/reverse search (`posts:reverse_search`), which finds unlisted
  duplicates too;
- tag usage counts;
- user upload and favourite counts;
- `GET /info`'s `postCount`.

## Share links

A share link gives anyone holding its URL access to one post's current file.
Creating it does not change `contentUrl` or `thumbnailUrl`. Links survive content
replacement; deleting the creator or post (including merging the source away)
revokes them. They have no version and create no snapshot.

- `POST /post/{id}/share-links` accepts optional `note` (up to 128 characters)
  and `expiresAt` (a future UTC timestamp). Requires `share_links:create`
  (regular by default) and a visible post. Each post may have at most 100 links.
- `GET /post/{id}/share-links` returns `{results: [...]}`: the caller's links
  with `share_links:list:self`, or all links with `share_links:list:any`.
- `GET /user/{name}/share-links` accepts `offset` and `limit`, and returns
  `query`, `offset`, `limit`, `total` and `results`. Requires `list:self` for
  oneself, or `list:any` for another user.
- `DELETE /share-link/{id}` revokes a link, with `share_links:delete:self` for
  one's own links or `share_links:delete:any` for any link.

The `self` privileges default to regular, the `any` privileges to administrator.
App-token rights do not include share link privileges.

Each resource contains `id`, `postId`, `user` (micro user), `note`,
`creationTime`, nullable `expiresAt`, `expired`, and `url`. Anyone allowed to
see the resource sees its reusable URL, with the configured `domain` prefix
or a relative `/share/<token>` path. Tokens are derived from the site's
`secret` and a random per-link salt; the database stores salts and lookup
hashes, never tokens. Changing `secret` invalidates every existing share link.

`GET /share/{token}` ignores Authorization and works without login in all
visibility modes. It rechecks expiry and the post's current NSFW tags (including
implications). `share_links_nsfw: false` (default; reported as `shareLinksNsfw`
by `/info`) prevents creation and delivery of NSFW share links. Enabling it
allows anonymous delivery even on a `nsfw-login` site. Unknown, wrong, revoked,
expired, NSFW-refused and deleted-post links all return the same 404 body.

Delivery requires the client image's nginx: the server returns an empty 200
with the post's `Content-Type` and `X-Accel-Redirect` to the internal `/_share/`
location. Reaching the server directly delivers no file. nginx disallows direct
access to `/_share/` and applies the upload security policy. Caches may keep
the file but must ask the server again each time (`Cache-Control: private,
no-cache`), so a revoked link stops at once. Share request tokens are omitted
from access logs.


## Site settings

`GET /site-settings` needs `site_settings:view`; `PUT /site-settings` needs
`site_settings:edit`. Both default to administrator and are unavailable to app
tokens. The response contains `version`, `fileLinksSigned` (a boolean, never a
secret), and `settings`: name, type, value, startingValue, stored, runtime,
choices (for choices) and min (for bounded integers).

config.yaml supplies starting values. Database overrides win, including after
editing config.yaml or restarting. Runtime settings can change immediately;
restart settings are listed read-only and must be set in config.yaml.

PUT accepts `{version, values: {name: value}}`, changing only named settings in
one transaction. A stale shared version answers 409; unknown, invalid or
restart-only names answer 400. A no-op does not bump the version. Send null to
delete an override and restore the starting value. `lithica-admin settings list`
shows both values; `settings reset <name>...` or `settings reset --all` removes
overrides from the shell.

Loaded modules may declare runtime settings under `<module>.<name>`, with
starting values in the module's config.yaml section. Unloading a module hides
its settings from the API and admin CLI and preserves their stored overrides.

### Feature switches

`GET /info` includes `features` with boolean `pools`, `favorites`, `scores`,
`notes` and `comments`. Comments and scores default to off; the other three
start on. A disabled feature's routes answer 404 `FeatureDisabledError`, naming
it. Comment scores require both comments and scores. Updating a post with a
notes key needs notes; creating a post with absent or empty notes still works.

Fields belonging to an off feature are omitted even when explicitly requested
with `fields=`. Clients should request only enabled fields. Its search filters,
sorts and special tokens fail with `SearchError`, naming the feature, rather
than ignoring the filter. `special:tumbleweed` needs comments, favorites and
scores. Existing data stays; deletion and merges still clean up or move it.

Pool snapshots in `GET /snapshots`, privileges in `/info` and counts in `/info`
remain available regardless of switches. No tokens or sorts of user, tag or
snapshot searches refer to these five features.

## Jobs

`GET /jobs` requires `jobs:list` and returns the usual offset/limit page, newest
first. Optional `status` (`queued`, `running`, `done`, `failed`) and `type` filters
select jobs. Lists omit payloads. `GET /job/{id}` requires `jobs:view` and includes
the JSON payload; a missing id gives 404. Both privileges default to administrator
and are forbidden to app tokens. There are no job mutation routes.

Use `lithica-admin jobs list [--status S] [--type T] [--limit N]` to inspect jobs,
and `lithica-admin jobs retry <id>...` or `jobs retry --failed` to retry failures.
Retries reset attempts and scheduling, retaining the last error until success.


### JSON temporary uploads

`POST /uploads` also accepts `{"contentBase64": "..."}` in JSON. Supply
exactly one of the multipart `content` file, `contentUrl`, or `contentBase64`.
Base64 uses the standard alphabet, required padding and no whitespace or
`data:` prefix. The answer is the same temporary upload token. Other routes
ignore `contentBase64`; use the token there.

`GET /info` reports `maxBase64UploadSize`, the smaller of the restart settings
`max_base64_upload_size` (64 MiB by default) and `max_upload_size`. Decoded
content exceeding it receives 413 `RequestTooLargeError`. All non-multipart
bodies are limited to `ceil(maxBase64UploadSize / 3) * 4 + 1 MiB`, including
metadata. Multipart bodies retain `max_upload_size`.


Cards are duplicates by SHA-256 of the canonical `{spec, card}` document data,
with the embedded book removed and binary fields stripped as on upload.
The current card document decides; avatar and book links do not affect identity.
The file checksum (including retired files) is checked too. Upload, import
(including dry run), card-file replacement and explicit kind promotion use
these checks; document
edits and restores do not. A hidden duplicate receives the bare
`PostAlreadyUploadedError`, without its ID or URLs.


A card document (schema version 2) names its main image as `avatar`, a media
post ID or `null`. Older versions without the field read as `null`; validation
drops deleted or non-media avatars. Other `avatar-of` relations are alternate
avatars. The card answer and `card` post field return a visible avatar as
`{id, thumbnailUrl, contentUrl, mimeType, listed}`, otherwise `null`. Fileless cards have a
`null` format. Replacing a file retains the main avatar.


### Cards and lorebooks from data

`POST /modules/cards/cards` (`create_card_from_data`) accepts a required `card`
JSON object (V1, V2 or V3), `safety` (required for creation), optional `tags`, `images` (below),
`lorebooks` (ordered lorebook post IDs, deduplicated after the embedded book,
at most 100 total), `externalIds` (`[{host, id}]`), `note` (at most 256
characters), `onExisting` (below), and `version` (the current document
version; only with `onExisting: "update"`).

`POST /modules/cards/lorebooks` (`create_lorebook_from_data`) accepts required
`book` JSON, `spec` (`v2` or `v3`, default `v3`), and the same safety, tags,
external IDs, note, `onExisting` and version options. It returns `{post, outcome}`; the card
route additionally returns `skippedImages`. `fields=` selects fields of `post`.
The outcome is `created`, `updated`, or `unchanged`, and describes the post's
document only: added images or external IDs alone still give `unchanged`.

Resolution is ordered:

1. Known external IDs must all name one visible post of the requested kind
   with a document. Conflicts, hidden targets and wrong kinds receive 409
   `ExternalIdTakenError` without post identifiers.
2. Otherwise a current card data hash (or identical book document on the same
   NSFW side) resolves the target. With external IDs, unknown IDs are added to
   it. Without IDs, it receives `PostAlreadyUploadedError` (bare if hidden).
3. Otherwise create a fileless post and document version 0, whatever
   `onExisting` says.

`onExisting` says what happens to a post found in steps 1 or 2: `keep` (the
default) or `update`; any other value is a `ValidationError`, and so is
`version` with `keep`. Lithica stays the source of truth after a first import,
so `keep` writes nothing of the post's content: no document version, no book
links, no avatar, and no images (none is read, created or related;
`skippedImages` is empty). It only adds the request's unknown external IDs and
answers `unchanged`; it does not need `posts:edit:document`. `update` writes
the request to the post as described below.

Creation requires `posts:create:identified`; new tags require `tags:create`.
External IDs require `posts:edit:external_ids`. Updates (`onExisting:
"update"`) also require
`posts:edit:document`, retain tags and safety, replace book links, and add IDs
without removing any. An omitted version uses the current version; a stale
version receives 409 as in the document API. Identical data creates no version.
Notes default to "Created from data." or "Updated from data.". Uploaded and
data-only cards share the same embedded-book splitting and lookup.
All changes in a request are transactional. App-token `write` includes these
privileges; `upload` is needed for temporary uploads and `read` for reading.


The card route accepts `images`, at most 200 objects. Each has `role`
(`avatar`, `alternate-avatar`, `gallery`, or `expression`), exactly one of
`token` (a temporary upload) or `postId` (visible media), and an optional
`label` (required and nonempty for expressions, trimmed, at most 128
characters). Only one image may be the main `avatar`. Avatar roles create
`avatar-of`, gallery creates `gallery-of`, and expressions create
`expression-of`. Repeating an image with the same relation type is invalid.

Tokens must contain an engine image, animation or video; JSON and CHARX are
refused with the image's zero-based index before posts are written. Existing
visible media is linked unchanged. A hidden, non-media or retired token match
is skipped: only its index appears in `skippedImages`, never its post ID.
A `postId` that is hidden, missing or not media is an indexed validation error.
New media is unlisted, with the card's safety and NSFW tag and the importing
user as uploader. A card PNG used here remains media. Existing relations are
no-ops; updates add images and remove none. A valid `avatar` image sets the
main avatar in the document; omitting it preserves the current avatar.
Images require `posts:edit:typed_relations`. Files are deferred until the rest
of the request succeeds, and partial new files are removed on rollback.
