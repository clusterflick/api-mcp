# api-mcp

> **[Clusterflick](https://clusterflick.com)** is the most complete guide to
> film in London: every listing from 500+ venues, from multiplexes to pub back
> rooms, in one search. Free and open source.
>
> This repository is the Cloudflare Worker that lets a reader's own AI
> assistant search those listings, as a remote
> [MCP](https://modelcontextprotocol.io) server. See the
> [Clusterflick organisation](https://github.com/clusterflick) for how the
> pieces fit together.

A reader asks their assistant "what horror is on near Brixton this weekend?",
and the assistant asks this Worker. The assistant does the thinking, so
Clusterflick pays for no model; each tool call is an ordinary Worker request.

Every tool needs a reader signed in. Any Clusterflick account will do: they all
have the `assistantAccess` capability until it's revoked from one. See
[Sign-in](#sign-in).

It's at `https://mcp.clusterflick.com/mcp`.

## Tools

All read-only, over the listings the site publishes. Every value is plain
words, as a person would say them, resolved with the site's own vocabulary:
its labels and aliases ("subs" is Subtitles), the people credited on what's
showing, the venues showing it and London's stations. A value that names
nothing, or more than one thing, is an error saying which, never a filter left
off: a search quietly wider than the one asked for reads as an answer.

| Tool                | What it answers                                                                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_screenings` | Films and events showing, soonest first, with their showings: by title, dates, time of day, near a station or venue, venues, event type, genre, director, cast, accessibility, occasion, format, festival, film club, minimum ratings and sold-out. |
| `get_film`          | One film by title (and year, when titles clash): its details, every showing from today, and the marathons and double bills that also screen it. For an event, the films in it, each with its own showings when it is also on by itself.             |
| `list_venues`       | The venues with something showing: all of them, or those near a place, nearest first.                                                                                                                                                               |

**The reader's lists**, when they allowed them (below): every film on their
watchlist or Seen list is marked `onWatchlist` or `seen`, and every showing or
venue among their venues `yourVenue`. `search_screenings` can leave out what
they've seen (`hideSeen`), and keep to their watchlist (`watchlistOnly`) or
their venues (`myVenuesOnly`, with `near` those of them near it). An empty
list is refused rather than searched, since an empty selection is no filter
at all; a connection without the lists says how to allow them.

`search_screenings` starts from the site's own default search (films,
multiple films and short films over the next week, finished showings hidden),
so the same search finds the same films on both. Its answer says what was
searched, in the site's words, and links the same search on the site.

**An answer says what it leaves out**, as the site's grid does, because an
assistant reads a short answer as the whole one. A search for a title usually
asks whether a film is on at all, and the default week can hide the answer: a
Zootropolis double bill in April went unmentioned until these were
added. Both come from `@clusterflick/catalogue`, so they say what the site
says.

- **A short answer** (one to three films, the site's `THIN_RESULT_LIMIT`)
  carries `outsideDates`: how many more films match outside the dates, when
  the next is on, and the search over every date on the site. It's
  `getHiddenByDate`, the site's "Expecting more results?" line. `{ films: 0 }`
  says nothing does, so the short answer is the whole one. A longer answer
  leaves it out, as the site leaves the line off a full grid.
- **An empty answer** carries `suggestions`: the site's empty-grid offers
  (`suggestFilterRelaxations`), each the change that would find something, in
  the site's words, with its count and the search on the site. Dates are one
  change among the rest (another event type, a wider radius, a title read as a
  genre or a director). An empty list says no change of one or two filters
  finds anything: nothing like it is showing.

A place is a Tube, Overground, Elizabeth line or DLR station, or a venue, as
on the site. Not a postcode or a borough: the site has neither as a place.

Answers are JSON. Every film and venue carries its page on clusterflick.com
and every showing where to book it; times are London's. Only what helps
someone choose goes in: an answer lands whole in the assistant's context, so
a search returns 10 films with 3 showings each by default, about 10,000
characters, and says how many there are in all.

## The listings

The Worker reads the listings the site publishes, not the pipeline's combined
data: the site's build joins in the ratings and more. It finds them from
`https://clusterflick.com/data/current.json`, the one file there with a fixed
name, and reads them with `@clusterflick/catalogue`, the package the site
searches with, so a search here means what it means there. The fetching and
its checks are the package's (`utils/fetch-listings`), shared with the alerts
Worker; how long they're held, and the fallback below, are this Worker's.

- **Held in the isolate**, about 21MB parsed, and shared by every call it
  serves.
- **Checked every five minutes** (`CHECK_EVERY_MS`), with `current.json`
  fetched uncached. A new release is a new meta file named there; anything
  else costs that one small request.
- **Read again each London day**, since reading drops earlier days'
  performances.
- **The last good copy while the site is down**, retrying after a minute;
  with none held, a tool says it couldn't search, never that nothing is on.
- **Refused in a format it wasn't built for.** Both `current.json` and the
  meta file carry `DATA_FORMAT_VERSION`; a release in another means moving to
  the catalogue version that reads it.

Each load is logged as `{"event":"listings-loaded","meta","generatedAt",
"films","ms"}`, and each failure as `{"event":"listings-unavailable",
"message","held"}`.

## Sign-in

OAuth 2.1, as MCP's 2026-07-28 authorization spec has it, from Cloudflare's
`@cloudflare/workers-oauth-provider`: it serves the discovery documents
(`/.well-known/oauth-protected-resource/mcp`,
`/.well-known/oauth-authorization-server`), client registration
(`/oauth/register`), the token endpoint (`/oauth/token`), and answers `/mcp`
without a valid token with the `401` that starts an assistant signing in. An
assistant identifies itself with a Client ID Metadata Document, which the spec
prefers, or by registering.

What it leaves to us is `src/authorize.ts`:

1. **`GET /authorize`** asks the reader whether to let the assistant search
   as them, and whether it may see their lists (a tick-box, ticked to start
   with), naming it (escaped: an assistant chooses its own name), saying
   where access goes, warning when that's an app on their computer, and
   giving a metadata document's domain. It can't be framed.
2. **`POST /authorize`**: Deny goes back to the assistant with
   `access_denied`. Allow goes to the site's `/connect/` (`CONNECT_URL`), since
   Firebase's sign-in lives there, with the `state` the library made.
3. **`POST /callback?state=…`**: `/connect/` posts the reader's Firebase ID
   token (`idToken`). It's checked as api-profiles checks one, then the
   account's `assistantAccess` is read fresh from Firestore. With it, the
   reader goes back to the assistant with a code, signed in as their uid
   (the token's `props`). Without it, they're told here, with a link back
   that tells the assistant only `access_denied`.

The library ties each step to the browser that started it with a cookie, and
each works once, for ten minutes: a reader fetching their sign-in email has
that long, and must open it in the same browser.

**Scopes** (`src/scopes.ts`): every connection has `listings`; `lists`, the
watchlist, Seen list and venues, is the reader's to untick. A connection keeps
the scopes it was given, so one made before a scope existed, or with it
unticked, lacks it until the reader connects it again; `/connections` returns
each connection's scopes for /personalise to say so. The lists are read
from Firestore (`src/reader-lists.ts`), one read of `users/{uid}` masked to
`watchlist`, `seen` and `favouriteVenues`, and held in the isolate for 30
seconds (`LISTS_TTL_MS`): long enough that a run of calls costs one read,
short enough that a film marked seen a minute ago isn't suggested. If that ever
costs too much, the site already tells api-profiles when a reader's lists
change, and could tell this Worker too. If they can't be read, the call is
refused rather than answered without them.

**After signing in**, an access token lasts an hour and is refreshed; a
connection lasts while it's used and ends after 30 days without a call. Every
call to `/mcp` then:

- **Is limited per reader**, 60 a minute (`CALL_LIMIT`), keyed on their uid.
- **Checks the capability again**, remembered for five minutes
  (`CAPABILITY_TTL_MS`), so revoking it stops their assistant within five
  minutes. Firestore unreachable is a 503, never a guess either way.
- **Is logged** as `{"event":"mcp-call","uid","tool","outcome","lists","ms"}`,
  never with what was searched for or what's on the reader's lists, only
  whether they were read. Sign-ins are logged as `mcp-sign-in`.

Firestore is read as this Worker's own service account, with Cloud Datastore
Viewer and nothing else. The ID token checks, the service account's token,
Firestore, the lists and the capability check are `@clusterflick/accounts`'
(`packages/accounts` in the site's repo), which the other Workers that act for
a reader share.

**A reader's connections**, for /personalise to list and disconnect
(`src/connections.ts`): `GET /connections` lists the assistants they've
connected, by name (a metadata document's domain beside it), newest first;
`DELETE /connections/<id>` disconnects one, and its tokens go with it;
`DELETE /connections` disconnects them all, which the site calls first when a
reader deletes their account, while it still has an ID token to call with. All
take the reader's Firebase ID token, answer the site's origin
(`CONNECT_URL`'s) for CORS, and skip the capability, so a reader whose access
was revoked can still see and remove what's connected. When it was last used
isn't kept: it would be a write on every call.

A daily cron sweeps the OAuth store (`OAUTH_KV`) for what KV's own expiry
leaves.

## Requests

`/mcp` is the MCP endpoint, served by the MCP SDK's stateless handler: a fresh
server for each request, built for the reader making it. It speaks the
2026-07-28 protocol and the stateless form of the 2025 one. A request from a
browser page is refused unless the page is local (the MCP Inspector).

**What's refused before any work is done** (`src/limits.ts`):

- **A batch**, several messages in one request: the per-reader limit would
  count its calls as one. MCP dropped batches in its 2025-06-18 revision.
- **A call over 64KB** (`MAX_CALL_BYTES`), or with a value or a list of them
  past the ceilings in `src/tools.ts`.
- **A registration over 8KB** (`MAX_REGISTRATION_BYTES`): each is kept in
  `OAUTH_KV` for 90 days.
- **More than 60 registrations, or 60 requests to `/authorize`, a minute from
  one IP** (`SIGN_IN_LIMIT`). Both write to `OAUTH_KV` before anyone has
  signed in. It's generous because assistants register from their own
  servers, so one IP can be many readers.

KV is billed apart from Workers, and the account's Workers spending limit
doesn't cover it, so a budget alert is what would notice.

## Working on it

```bash
npm install
npm test          # Vitest in the Workers runtime
npm run lint      # tsc over the Worker and the tests
npm run dev       # http://localhost:8789/mcp
```

`npm test` runs the whole sign-in in the Workers runtime against fakes of
the site, Google and Firestore, with a Firebase key made up for the tests;
its bindings are pinned in `vitest.config.ts`, so nothing in `.dev.vars`
reaches it.

To sign in for real, locally:

1. Copy `.dev.vars.example` to `.dev.vars`, with this Worker's service
   account key, and the localhost addresses it gives.
2. Run the site's `next dev` with `NEXT_PUBLIC_MCP_ORIGIN=http://localhost:8789`,
   so its `/connect/` posts here.
3. `npm run dev`, then point an assistant at `http://localhost:8789/mcp`, for
   example `claude mcp add --transport http clusterflick-local
http://localhost:8789/mcp`. It reads the live site's listings, and the
   live project's capabilities: any account that hasn't had
   `assistantAccess` revoked can sign in.

To read listings from somewhere else, such as a local copy of the site's
`public/data/`, set the origin: `npx wrangler dev --var
SITE_ORIGIN:http://127.0.0.1:8791`. The copy needs a `current.json` naming
its meta file, which the site's build writes.

## Deployment

`.github/workflows/deploy.yml` lints and tests every push and pull request,
and deploys on pushes to `main`. The service account key is a secret stored
on the Worker: it persists across deploys and never goes in the repo or CI.

The site's `/connect/` must be live before the Worker is any use: without it,
every sign-in ends at a 404.

`mcp.clusterflick.com` is a custom domain (`wrangler.jsonc`'s `routes`):
Cloudflare made its DNS record and certificate on the first deploy.

### The MCP Registry

`server.json` describes this server to the official
[MCP Registry](https://registry.modelcontextprotocol.io), which other
directories copy. It's published by hand, from a laptop: a published version
can't be changed, so a change to `server.json` needs a new `version`, with
`SERVER_VERSION` in `src/tools.ts` to match (`test/server-json.test.ts`).

The name, `com.clusterflick/mcp`, is ours because we hold the domain. A key
proves it: the public half is a TXT record on `clusterflick.com`, and the
private half signs in to publish. Making the key, once, somewhere outside this
repository (macOS's own `openssl` may not make this kind of key; Homebrew's
does):

```sh
openssl genpkey -algorithm Ed25519 -out mcp-registry.pem
echo "v=MCPv1; k=ed25519; p=$(openssl pkey -in mcp-registry.pem -pubout -outform DER | tail -c 32 | base64)"
```

Add the line it prints as a TXT record on `clusterflick.com` (name `@`) in
Cloudflare, beside any already there, and keep `mcp-registry.pem` in a
password manager. If it's lost or leaked, make another and replace the record.

To publish, from this directory:

```sh
brew install mcp-publisher
export MCP_PRIVATE_KEY="$(openssl pkey -in ~/path/to/mcp-registry.pem -outform DER | tail -c 32 | od -An -tx1 | tr -d ' \n')"
echo ${#MCP_PRIVATE_KEY} # 64, or something's wrong with the key
mcp-publisher login dns --domain clusterflick.com
mcp-publisher publish
mcp-publisher logout
unset MCP_PRIVATE_KEY
```

### The ChatGPT plugin

`chatgpt/` is what ChatGPT's directory lists: `plugin.json` (the listing, the
review's test cases and where it's published) and `mcp.json` (this server's
address and sign-in). `npm run chatgpt-plugin` zips it for
[the portal](https://platform.openai.com/plugins). An upload needs a new
`version`. `test/chatgpt-plugin.test.ts` holds it to the Worker and to the
portal's limits.

- **The domain** is proved by a token the portal gives. Put it in
  `OPENAI_APPS_CHALLENGE` (`wrangler.jsonc`) and deploy: the Worker serves it
  at `/.well-known/openai-apps-challenge`.
- **ChatGPT gets no booking links.** Its directory refuses plugins that link
  to a checkout, and many venues' booking links are one, so a connection made
  by ChatGPT (`src/clients.ts`) leaves `bookingUrl` out and is told to link
  the film's page, which has them.
- **Reviewers sign in** as the site's demo account: see "The demo account" in
  the site's `docs/personalisation.md`. Refresh it before a submission. Its
  password goes in the portal's form, never in the package.

### The service account

In the Google Cloud console for `clusterflick-com`, under IAM → Service
accounts, there's one for this Worker alone, `api-mcp`, with the **Cloud
Datastore Viewer** role (`roles/datastore.viewer`) and nothing else. That
role reads every document in the project, since Firestore has no narrower IAM
role; what this Worker reads is limited by its code, to a reader's
capabilities.

### First deploy

As api-profiles' was: CI can't create a Worker whose `wrangler.jsonc`
requires a secret, and `wrangler secret put` only works on one that exists.
So the first deploy was from a machine with the key, creating the Worker and
its secret together, from a file holding only the secret (`.dev.vars` also
points the Worker at localhost):

```sh
grep "^FIREBASE_SERVICE_ACCOUNT=" .dev.vars > /tmp/mcp.env
npx wrangler deploy --secrets-file /tmp/mcp.env
rm /tmp/mcp.env
```

The OAuth store was created first, and its id is in `wrangler.jsonc`:
`npx wrangler kv namespace create OAUTH_KV`.

CI deploys with the repository secrets `CLOUDFLARE_API_TOKEN` (the "Edit
Cloudflare Workers" template, scoped to the account and the
`clusterflick.com` zone) and `CLOUDFLARE_ACCOUNT_ID`.

### Rotating the key

Create a new key for the service account, then:

```sh
node -e 'process.stdout.write(JSON.stringify(require("./new-key.json")))' | npx wrangler secret put FIREBASE_SERVICE_ACCOUNT
```

and delete the old key in the console.

## Licence

MIT, as the site.
