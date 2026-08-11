# JobPulse — Codebase Guide

A complete walkthrough of this project, written for someone who has to explain it
out loud. Every folder, every file, and every decision an interviewer is likely to
poke at.

Jargon is defined the first time it appears. Nothing is assumed.

---

## Table of contents

1. [What the app does](#1-what-the-app-does)
2. [How to answer "tell me about this project"](#2-how-to-answer-tell-me-about-this-project)
3. [The tech stack — every library and why](#3-the-tech-stack--every-library-and-why)
4. [The one diagram that explains everything](#4-the-one-diagram-that-explains-everything)
5. [The database](#5-the-database)
6. [Folder map](#6-folder-map)
7. [Layer 1 — the manual tracker](#7-layer-1--the-manual-tracker)
8. [Layer 2 — the Gmail pipeline](#8-layer-2--the-gmail-pipeline)
9. [Security](#9-security)
10. [Tests](#10-tests)
11. [The seven decisions to have ready](#11-the-seven-decisions-to-have-ready)
12. [Bugs found and fixed](#12-bugs-found-and-fixed)
13. [Weaknesses — answer these honestly](#13-weaknesses--answer-these-honestly)
14. [Running it](#14-running-it)
15. [Interview drill](#15-interview-drill)

---

## 1. What the app does

A job application tracker. You can add applications by hand — company, role,
salary, notes, status.

The part that makes it interesting: **it reads your Gmail and updates itself.**

Normally you apply for a job, then get a rejection email three weeks later, and
your tracker is out of date because you forgot to go and move the card. JobPulse
reads your mail, works out that "Unfortunately we've decided to move forward with
other candidates" is a rejection from TechCorp, finds your TechCorp application,
and moves it to Rejected. When it isn't confident enough, it asks you instead of
guessing.

Three rules the whole design serves:

- **Read-only.** The app can read Gmail. It cannot send, delete, or modify.
- **Email bodies are never stored.** Only the sender, the subject, Gmail's own
  short preview text, and the conclusion drawn.
- **It asks when unsure.** Wrong automatic updates are worse than no automatic
  updates, because you stop trusting the tool.

---

## 2. How to answer "tell me about this project"

Three lengths. Learn all three.

### 15 seconds

> A job application tracker that updates itself from Gmail. It reads your mail
> read-only, uses a language model to classify job-related emails, matches them to
> the right application, and either updates the status or puts it in a review queue
> when it isn't confident.

### 1 minute

> The problem with job trackers is that keeping them updated is manual work, so
> people stop doing it. JobPulse syncs from Gmail instead.
>
> There's a funnel. Cheap checks run first: a keyword filter on the subject line
> that costs nothing, then a cheap "is this even job mail?" model call, then a more
> expensive extraction call that pulls out the company, the role, and what kind of
> email it is. Each stage only sees what survived the one before, so the expensive
> part handles very little traffic.
>
> Then it matches the email to an application — by email thread first, then the
> posting domain, then the company name, then fuzzy text matching in Postgres. And
> then a set of rules decides whether to act or ask. A rejection never
> automatically overwrites an offer, at any confidence — that's the kind of mistake
> that makes people stop trusting the app.

### 5 minutes

Add these:

> Storage is Postgres with Prisma. The Gmail refresh token — the long-lived
> credential — is encrypted with AES-256-GCM before it's stored.
>
> Sync runs on a cron every twenty minutes and uses Gmail's History API, which
> returns only what's changed since a saved bookmark rather than re-scanning a date
> range. Google only keeps about a week of history, so an expired bookmark is
> normal operation, not an error — it falls back to a timestamp query and starts a
> fresh bookmark.
>
> There's a table recording every message already processed, so a retried cron is a
> no-op rather than a source of duplicate work and duplicate model spend.
>
> Around 253 tests. The transition rules — the code that changes a status without a
> human involved — have the heaviest coverage, because a bug there doesn't crash,
> it silently rewrites the record you care most about.

---

## 3. The tech stack — every library and why

### The framework

| Thing | Version | What it is |
|---|---|---|
| **Next.js** | 16.3.0 | React framework. Handles routing, server rendering, and API endpoints in one project. |
| **React** | 19.2.8 | The UI library. |
| **TypeScript** | 5 | JavaScript with types. Catches mistakes before the code runs. |

**Jargon: App Router.** Next.js decides URLs from folder names. A file at
`app/review/page.tsx` becomes the `/review` page. No routing config file.

**Jargon: Server Component.** By default in this Next.js version, React components
run *on the server*. They can query the database directly — no separate API needed.
Only components marked `'use client'` at the top ship to the browser.

**Jargon: Server Action.** A function marked `'use server'` that a browser form can
call directly. Next.js generates the network plumbing. It's how every form in this
app saves data — `app/applications/actions.ts` is a file of these.

Why it matters in interview: this app has almost no traditional REST API. Pages
query the database; forms call server actions. The only real HTTP endpoints are
OAuth callbacks and the cron route, because those are called by *Google* and
*Vercel*, not by this app's own UI.

### Database

| Thing | Version | What it is |
|---|---|---|
| **PostgreSQL** | 16+ | The database. |
| **Prisma** | 7.9.1 | The ORM. |
| **@prisma/adapter-pg** | 7.9.1 | The Postgres driver Prisma 7 requires. |
| **pg_trgm** | Postgres extension | Fuzzy text matching. |

**Jargon: ORM (Object-Relational Mapper).** Lets you write
`db.application.findMany()` instead of `SELECT * FROM "Application"`. You describe
your tables once in `prisma/schema.prisma`; Prisma generates a typed client, so
`application.compnay` is a compile error rather than a runtime `undefined`.

**Jargon: migration.** A file of SQL recording one change to the database
structure. Four live in `prisma/migrations/`. They run in order, so any machine can
rebuild the exact same database from scratch.

Prisma 7 specifics worth knowing, because they're recent breaking changes:

- The generator is `provider = "prisma-client"`, not the older `prisma-client-js`
- Output goes to an explicit folder — here `generated/prisma`, which is
  **gitignored** and rebuilt by `postinstall`
- The connection string lives in `prisma.config.ts`, not in the schema file
- A **driver adapter** is now required — that's `@prisma/adapter-pg`
- Row types are named `<Model>Model`, e.g. `GmailConnectionModel`

### Auth

| Thing | Version | What it is |
|---|---|---|
| **Auth.js (next-auth)** | 5.0.0-beta.32 | Handles "sign in with Google". |
| **@auth/prisma-adapter** | 2.11 | Stores users and sessions in Postgres. |
| **googleapis** | 174 | Google's official client, used for Gmail and the OAuth exchange. |

**Jargon: OAuth.** How you log into one app using another account, without ever
giving that app your password. You're bounced to Google, Google asks "allow this
app?", and if you agree Google hands the app a token.

**Jargon: scope.** Exactly what a token is allowed to do. This app uses two
different scopes: `openid email profile` for login (just who you are), and
`gmail.readonly` for mail access. **Read-only is enforced by Google**, not by
politeness — the token physically cannot send or delete mail.

**Jargon: access token vs refresh token.** An access token expires in about an
hour. A refresh token doesn't, and can be exchanged for new access tokens forever.
That's why the refresh token is the one that gets encrypted: it's the valuable
credential.

### The classifier

| Thing | Version | What it is |
|---|---|---|
| **openai** | 7.4 | The client library — used for **every** provider except Anthropic. |
| **@anthropic-ai/sdk** | 0.115 | Anthropic's client, one of the provider options. |
| **zod** | 4.4 | Describes the shape of data and validates it. |

The `openai` package here is doing something worth explaining: most providers —
Groq, Gemini, Cerebras, OpenRouter, Hugging Face, a local Ollama server — all
accept the same request format that OpenAI defined. So there is **one
implementation** for six providers, differing only in a base URL. Switching
providers is two environment variables and zero code changes.

**Jargon: LLM (Large Language Model).** The kind of AI that reads and writes text.
Here it answers two narrow questions rather than chatting.

**Jargon: structured output.** Forcing the model to reply as JSON matching a fixed
shape, instead of prose. Requested via `response_format` where the provider
supports it, and validated with Zod either way.

### UI

| Thing | What it is |
|---|---|
| **Tailwind CSS 4** | Styling by class name — `flex gap-2 rounded-lg` instead of a CSS file. |
| **shadcn/ui** | Copy-paste components. Not an installed dependency — the code lives in `components/ui/` and is yours to edit. |
| **@base-ui/react** | The unstyled, accessible primitives shadcn builds on. **Note:** this project's shadcn sits on Base UI, not Radix — so there's no `asChild` prop, which is why `components/ui/button-link.tsx` exists. |
| **lucide-react** | Icons. |
| **sonner** | Toast pop-ups. |
| **next-themes** | Light/dark switching. |
| **clsx** + **tailwind-merge** | Join class names conditionally and resolve conflicts (`p-2 p-4` → `p-4`). |
| **class-variance-authority** | Define component variants — a button's sizes and colours in one typed place. |

### Tooling

| Thing | What it is |
|---|---|
| **Vitest 4** | Test runner. |
| **tsx** | Runs a TypeScript file directly — used by the `scripts/`. |
| **ESLint 9** | Catches bad patterns. |
| **dotenv** | Loads `.env` for standalone scripts. |
| **Vercel Cron** | Calls a URL on a schedule. Configured in `vercel.json`: every 20 minutes. |

---

## 4. The one diagram that explains everything

If you memorise one thing, memorise this. It's the sync funnel.

```
        ┌──────────────────────────────────────────────┐
        │  Vercel Cron — every 20 minutes              │
        └────────────────────┬─────────────────────────┘
                             ▼
   1. ENUMERATE          Which messages are new?
                         Gmail History API from a saved bookmark
                             │
                             ▼
   2. ALREADY SEEN?      Skip anything in ProcessedMessage
                         (this is what makes reruns safe)
                             │
                             ▼
   3. HEADERS            Fetch sender + subject + preview only.
                         NOT the body.
                             │
                             ▼
   4. PREFILTER          Keyword rules. £0.00, no API call.
                         Drops ~50% on a real job-hunting inbox
                             │
                             ▼
   5. STAGE A            Cheap model call: "is this job mail at all?"
                         Sees only sender + subject + preview
                             │
                             ▼
   6. STAGE B            NOW fetch the body. Expensive model call:
                         category, company, job title, confidence
                             │
                             ▼
   7. MATCH              Which application is this about?
                         thread → domain → exact name → fuzzy
                             │
                             ▼
   8. DECIDE             Rules. Apply it, or ask the human?
                             │
             ┌───────────────┼───────────────┐
             ▼               ▼               ▼
          APPLY          REVIEW          LOG_ONLY
       update status    ask the user    note it, change nothing
             │               │               │
             └───────────────┼───────────────┘
                             ▼
   9. RECORD             Write to ProcessedMessage
                             │
                             ▼
  10. MOVE BOOKMARK      Only after the WHOLE batch succeeded
```

**Why the order is the point:** each stage costs more than the one above it, and
each stage only sees what survived. Step 4 is free and removes half. Step 6 —
the expensive one — sees a small fraction of the mailbox.

**The two invariants** (an invariant is a rule that must always hold):

1. **The bookmark moves only after the whole batch succeeds.** Move it per-message
   and a crash halfway through leaves the remaining messages *behind* the new
   bookmark — Gmail will never mention them again. They'd be lost permanently.
2. **Every message is processed in its own try/catch and recorded.** One malformed
   email cannot kill the batch, and a rerun is a no-op.

---

## 5. The database

Defined in `prisma/schema.prisma`. Nine tables.

### Auth tables (shapes dictated by Auth.js — don't rename fields)

| Table | Holds |
|---|---|
| `User` | id, email, name, image |
| `Account` | The link to a Google login |
| `Session` | Active login sessions |
| `VerificationToken` | Unused here; required by the adapter |

**Why database sessions and not JWTs?** A **JWT** (JSON Web Token) is a signed
token the browser holds; the server trusts it without a lookup. Fast — but it
can't be revoked, because the server isn't checking anything. This app stores
sessions in the database instead, so revoking Gmail access or a session takes
effect *immediately* rather than whenever a token happens to expire.

### `Application` — the core table

Ordinary columns: `company`, `title`, `url`, `status`, `appliedAt`,
`locationType`, `salaryMin`, `salaryMax`, `salaryCurrency`, `notes`, `cvVersion`.

Four columns worth explaining, because each is a decision:

**`companyNormalized`** — lowercased, punctuation removed, legal suffixes
(Inc, Ltd, GmbH…) stripped. `"TechCorp, Inc."` → `"techcorp"`. Computed on every
save so the matcher never has to normalise at query time.

**`companyCompact`** — lowercased, all non-letters removed, suffixes **kept**.
`"Tech Corp"` → `"techcorp"`.

Why two? Because one form cannot handle both of these:

```
"Globex Corporation" ≈ "Globex"    needs the suffix STRIPPED
"Tech Corp"          ≈ "TechCorp"  needs the suffix KEPT
```

Strip suffixes and the second breaks: `"Tech Corp"` becomes `"tech"` while
`"TechCorp"` is one fused word and stays `"techcorp"`. Two spellings of the same
company stop matching. So both forms are stored and **compared crosswise** — more
on that in §8.

**`statusSource`** — `MANUAL` or `EMAIL`. Which side last set the status. Without
it the pipeline can't tell a human decision from its own earlier guess, and the
confidence gate has nothing to key off.

**`lastActivityAt`** — timestamp of the newest timeline event, copied onto the row.
This is **denormalisation** (deliberately duplicating data to avoid a join). The
list view and the ghosted calculation become one indexed read instead of a subquery
per row.

### `ApplicationStatus` — and the missing value

```
SAVED → APPLIED → INTERVIEWING → OFFER
                REJECTED (terminal, off to the side)
```

**There is no `GHOSTED`.** This is the single best question to be asked, so have
the answer ready:

> Ghosted means you applied and nobody ever replied. It's the *absence* of events,
> not an event. Nothing in the pipeline could ever set it — there's no email that
> says "we're ignoring you". As a stored value it would need a nightly cron to set
> it, and matching logic to un-set it when a reply finally arrives six weeks later.
> As a calculation it needs neither: when an email lands, `lastActivityAt` moves and
> the row simply stops being ghosted, because the rule stops being true.

It's computed in `lib/ghosted.ts`: status is `APPLIED` **and** `lastActivityAt` is
more than 30 days ago. Only `APPLIED` qualifies — `SAVED` means you never applied,
`INTERVIEWING` and `OFFER` mean they replied, `REJECTED` is an answer.

### `TimelineEvent` — the history of one application

Types: `CREATED`, `STATUS_CHANGE`, `NOTE`, `EMAIL_MATCHED`.

Two columns carry the weight: `gmailMessageId` and **`gmailThreadId`**.

Storing the thread id is what makes the matcher's strongest signal possible. An
interview invite is almost always a reply *inside* the confirmation email's thread.
So once one email in a conversation is linked to an application, every later email
in that thread is identified by a single indexed lookup — no company extraction, no
fuzzy scoring, nothing to get wrong.

### `ReviewItem` — the queue of things to ask about

Holds `fromAddress`, `fromName`, `subject`, `snippet`, `receivedAt`, plus the
classification (`category`, `confidence`, `extracted` JSON) and the suggestion
(`suggestedApplicationId`, `proposedStatus`, `matchReason`).

`snippet` is Gmail's own ~150-character preview. **Sender + subject + snippet is
enough to recognise an email; the body is never stored.** That sentence is the
privacy promise made concrete.

State: `PENDING` → `CONFIRMED` or `DISMISSED`. Dismissed rows are kept, not
deleted, so a user can see what they dismissed rather than wondering where an email
went.

### `ProcessedMessage` — the idempotency ledger

**Jargon: idempotent.** Doing it twice has the same effect as doing it once.

Not in the original spec, and load-bearing. One row per Gmail message per user,
with the outcome. Why it must exist:

- Gmail's history feed **overlaps** between polls
- Vercel **retries** failed cron runs
- A deploy mid-sync **re-runs** the batch

Without it, one rejection email gets classified three times, costs three model
calls, and writes three timeline events. With it, the whole pipeline is safe to
re-run — which is also what made sync replayable while debugging without corrupting
data.

Outcomes: `IGNORED_PREFILTER`, `IGNORED_STAGE_A`, `MATCHED`, `AUTO_CREATED`,
`REVIEW`, `NO_ACTION`, `ERROR`.

**`attempts` (integer, default 1)** exists because of a real bug — see §12.

### `GmailConnection` — one per user

| Column | Purpose |
|---|---|
| `refreshTokenCiphertext` / `refreshTokenIv` / `refreshTokenAuthTag` | The encrypted token, in three parts |
| `historyId` | Gmail's bookmark. Null until the first successful sync |
| `lastSyncedAt`, `lastSyncError`, `status` | Health |
| `backfillCompletedAt` | Null until the first 30-day import finishes |

Three columns for the token, not one packed string, **so a partial write can never
look like a valid token** — it fails the authentication check instead.

`backfillCompletedAt` being null is what holds the pipeline in
"review-everything" mode during the first import.

### The migrations

| Migration | What it does |
|---|---|
| `20260806000000_init` | All tables |
| `20260806000001_pg_trgm` | Enables the `pg_trgm` extension, adds GIN trigram indexes |
| `20260806000002_company_compact` | Adds `companyCompact` — the bug fix from §12 |
| `20260807000000_processed_attempts` | Adds `attempts` — the other bug fix from §12 |

**Jargon: trigram.** A three-character slice. `"techcorp"` → `tec`, `ech`, `chc`…
Two strings are similar if they share many trigrams. That's how the database
measures "these are nearly the same word" without knowing anything about spelling.

**Jargon: GIN index.** An index type suited to "does this contain that?" questions.
Without it, fuzzy matching would scan every row.

---

## 6. Folder map

```
app/                    Pages and HTTP endpoints (URLs come from folder names)
  page.tsx              /            dashboard
  signin/               /signin
  applications/         /applications, /new, /[id], /[id]/edit
    actions.ts          server actions: create, update, setStatus, addNote, delete
  review/               /review      the queue
    actions.ts          server actions: confirm, create-from-item, dismiss
  settings/gmail/       /settings/gmail   connect and disconnect
  privacy/              /privacy
  api/
    auth/[...nextauth]/ Auth.js endpoints
    gmail/connect/      starts the Gmail consent grant
    gmail/callback/     finishes it, encrypts and stores the token
    cron/sync/          the endpoint Vercel Cron calls

lib/                    All the logic. No React in here.
  db.ts                 the Prisma client, one shared instance
  session.ts            who is logged in
  normalize.ts          company/title normalisation — ONE shared path
  ghosted.ts            the calculated status
  applications.ts       queries          (server-only)
  application-display.ts labels/formatting (safe in the browser)
  crypto.ts             AES-256-GCM + constant-time compare
  retry.ts              retry with backoff and jitter
  email-body.ts         MIME → clean text
  match.ts              which application is this email about?
  transitions.ts        should we act, or ask?
  apply.ts              the single write path
  sync.ts               the funnel, orchestrating everything
  gmail/
    oauth.ts            consent URL, code exchange, revoke
    client.ts           builds an authorised Gmail client
    enumerate.ts        which messages to look at
    fetch.ts            metadata, then body separately
    prefilter.ts        the free keyword tier
    sender.ts           From-header parsing, ATS recognition
  classify/
    prompts.ts          Zod schemas + the prompt text
    providers.ts        seven providers behind one interface
    index.ts            two-stage orchestration

components/             React components
  ui/                   shadcn/ui primitives (yours to edit)
  application-form.tsx  application-actions.tsx  status-badge.tsx
  timeline.tsx  gmail-connection.tsx  review-card.tsx  review-bulk.tsx

prisma/                 schema.prisma, migrations/, seed.ts
test/                   12 files, 253 tests, fixtures/emails.ts
scripts/                four diagnostics (check:google, check:gmail,
                        check:classifier, pipeline:dry-run)
docs/                   the original spec, and this guide
```

**The layering rule:** `app/` may import from `lib/`. `lib/` never imports from
`app/`. So the logic is testable without rendering anything — which is why the test
suite runs in 1.4 seconds.

---

## 7. Layer 1 — the manual tracker

The plain part of the app. It exists so the pipeline has somewhere to put its
conclusions, and somewhere for a human to overrule them.

### `lib/applications.ts` vs `lib/application-display.ts`

These two were once one file, and splitting them fixed a real build failure. Worth
knowing because it's a genuinely instructive bug:

A client component (`status-badge.tsx`) needed one label constant. That import
pulled in the query module → which pulled in `lib/db.ts` → which dragged the
Postgres driver into the **browser** bundle. `next build` failed with an error
pointing nowhere near the cause.

Nothing about a status label needs a database. So:

- `lib/applications.ts` — queries, imports `db`, **server-only**
- `lib/application-display.ts` — labels, ordering, formatters, **imports nothing
  server-only**

### `app/applications/actions.ts`

Every mutation. Each one follows the same four steps, and it's worth being able to
recite them:

1. `requireUserIdOrThrow()` — authenticate
2. Zod `safeParse` — validate
3. `db.$transaction` — write the row **and** its timeline event together
4. `revalidatePath` — tell Next.js to refresh the cached page

**Jargon: transaction.** Several writes that all succeed or all fail. Used here so
an application can never exist without its creation event, and a status can never
change without a record of it.

Details worth mentioning:

- **Ownership is checked with `findFirst({ where: { id, userId } })`**, not
  `findUnique({ where: { id } })` followed by a comparison. Someone else's id is
  simply *not found* — the check can't be forgotten.
- URLs are validated by **constructing** `new URL()` rather than a regex, so it
  survives Zod major versions.
- Empty form fields become `null`, not validation errors.
- A status past `SAVED` with no date is treated as "applied now" — the intent is
  unambiguous, so don't reject it.
- Editing a status sets `statusSource: 'MANUAL'`, which **raises the automatic bar
  from 0.85 to 0.92** for that row afterwards.
- A note updates `lastActivityAt`, which resets the ghosted clock. Correct: you
  were still engaged.

### `lib/session.ts` and the dev bypass

`currentUserId()` reads the Auth.js session. There's also a bypass that returns the
seeded user — but only when **both** `NODE_ENV !== 'production'` **and**
`DEV_AUTH_BYPASS=1`.

Two conditions on purpose, so one variable set by accident can't reach it, and the
branch is dead code in a production build.

Why it exists: the real auth is Google OAuth, which needs a Google Cloud project.
This let the UI be built and verified against seeded data before those credentials
existed. The alternative — switching the whole app to JWT sessions to accommodate a
fake credentials provider — would have compromised the real design for local
convenience.

---

## 8. Layer 2 — the Gmail pipeline

The interesting half. Walk it in funnel order.

### 8.1 Connecting Gmail — `lib/gmail/oauth.ts`

Two Google grants, deliberately separate:

| | Login (`auth.ts`) | Gmail (`lib/gmail/oauth.ts`) |
|---|---|---|
| Scope | `openid email profile` | `gmail.readonly` |
| When | Sign-in | Only when the user visits settings and clicks Connect |
| Wants a refresh token? | No | **Yes** |

**Why separate?** Two reasons, and give both:

1. A first-time visitor should not be asked for mailbox access before they've seen
   what the app does. It's the fastest way to lose them.
2. Revoking Gmail shouldn't log you out.

There's also a third, more technical reason this project uses Auth.js rather than a
managed auth service: **this flow needs the raw refresh token** so it can be
encrypted and stored under our own control.

**Two parameters that are load-bearing and easy to get wrong:**

```ts
access_type: 'offline',   // without this: no refresh token at all,
                          // so sync dies within the hour, forever
prompt: 'consent',        // Google issues a refresh token only on a user's
                          // FIRST authorisation. Without forcing the consent
                          // screen, a user who disconnects and reconnects gets
                          // an access token with NO refresh token — and sync
                          // fails silently an hour later
```

That second one is excellent interview material: it costs one extra screen and
removes an entire class of un-debuggable breakage.

**CSRF protection.** *(Jargon: CSRF — cross-site request forgery, tricking a
logged-in user's browser into making a request they didn't intend.)*
`connect/route.ts` generates 32 random bytes, stores them in an httpOnly cookie,
and sends them to Google as `state`. `callback/route.ts` compares what Google sends
back — **in constant time** — and a missing cookie is a failure, not a skipped
check. Without this, an attacker could trick a signed-in user into attaching *the
attacker's* mailbox.

The cookie is `sameSite: 'lax'` because it must survive the top-level redirect back
from Google, and expires in 10 minutes.

**Which mailbox got connected** is read from Gmail's own profile, not assumed from
the login session — a user can pick a different Google account on the consent
screen, and storing the wrong address would make the settings page quietly lie.

**Disconnecting revokes at Google too.** Deleting only our row would leave the app
listed under the user's Google permissions forever, reading as "still has access".
It's best-effort: a failure there must not block the local disconnect, or a user
could be stuck unable to disconnect at all.

### 8.2 Encrypting the token — `lib/crypto.ts`

**AES-256-GCM.** AES-256 is the cipher. GCM is the mode, and the mode is the
decision:

> GCM is **authenticated**. A tampered or truncated ciphertext fails loudly on
> decrypt instead of yielding plausible garbage that the Gmail client would then try
> to use. A refresh token is a long-lived credential to somebody's mailbox — silent
> corruption is not an acceptable failure mode. CBC would decrypt rubbish quite
> happily.

Three pieces come out, stored in three columns:

- **ciphertext** — the encrypted bytes
- **IV** (initialisation vector) — 12 random bytes, fresh every time. *Reusing an
  IV under the same key destroys GCM's guarantees entirely.*
- **auth tag** — 16 bytes proving the ciphertext wasn't altered

The key comes from `TOKEN_ENCRYPTION_KEY` and is validated strictly: must be
base64, must decode to exactly 32 bytes. A short key fails at the first encryption
rather than silently producing tokens nobody can decrypt.

Every decrypt failure raises the **same** message, so nothing about *why* it failed
leaks.

`safeCompare()` — constant-time comparison for the cron secret and OAuth state. A
plain `===` returns early on the first differing character, so the time it takes
leaks the secret's prefix. An attacker can guess it one character at a time.

### 8.3 Deciding what to look at — `lib/gmail/enumerate.ts`

Three paths, chosen by the stored bookmark rather than by configuration:

**1. No bookmark → backfill.** First connect. Query the last 30 days, capped at
**300 messages**. The cap exists because a very old mailbox could otherwise return
thousands on day one, blow the function's time limit, and leave the user with a
review queue nobody would work through.

**2. Bookmark present → incremental.** The normal path. `history.list` returns only
what's changed. Filters to `messageAdded` only — label changes and deletions can't
tell you anything new about an application. Skips `SENT` and `DRAFT`, which aren't
inbound news.

**3. Bookmark expired → timestamp fallback.** Google keeps only ~1 week of history.
Leave the app idle for ten days and the bookmark expires **every time**. Gmail
returns 404 or 410; the code catches that, queries by timestamp instead, and
establishes a fresh bookmark.

Two details:

- The fallback reaches back **one extra day** before `lastSyncedAt`, so a message
  that arrived during the gap can't slip between the two windows. Re-processing is
  free — `ProcessedMessage` makes it idempotent.
- **No label restriction anywhere.** Rejections routinely get auto-filed into
  Promotions or archived before the user sees them. Restricting to `INBOX` would
  miss exactly the mail that matters most.

### 8.4 Fetching — `lib/gmail/fetch.ts`

Two separate functions, and the separation *is* the privacy design:

- `fetchMetadata()` — `format: 'metadata'`. Returns headers and Gmail's snippet.
  **Not the body.** Enough for the prefilter and Stage A.
- `fetchBodyText()` — `format: 'full'`. Called **only** when Stage B is actually
  going to run.

So bodies are pulled for the smallest possible set of messages. That's both a cost
saving and the practical form of the privacy promise.

`lib/email-body.ts` then cleans it:

- Walks the **MIME** tree *(the standard for structuring emails with multiple parts
  and attachments)* and prefers `text/plain` — no HTML parsing needed, and it's what
  the sender's mail client considered readable
- Falls back to a small HTML-to-text pass
- **Strips quoted replies.** This matters for *accuracy*, not just token count: an
  interview invite that quotes the original rejection underneath would otherwise
  give the model contradictory evidence in one blob
- Truncates to 4000 characters, on a word boundary

None of this is ever written to the database.

### 8.5 The free tier — `lib/gmail/prefilter.ts`

Keyword rules on sender, subject and snippet. Zero API calls, zero tokens, zero
cost.

**Tuned for recall over precision.** *(Recall = catching everything relevant, even
at the cost of false alarms.)* The reasoning:

> A false positive costs a fraction of a cent at Stage A. A false negative means a
> rejection email is never seen and the application sits at "applied" forever. When
> in doubt, pass.

The rules, in order:

1. In Spam → drop. Gmail's other categories are hints, not verdicts — real
   rejections land in Promotions all the time — so only SPAM is decisive.
2. Sender is a real **ATS** *(Applicant Tracking System — Greenhouse, Lever, Ashby,
   Workday: the platforms companies use to send candidate mail)* → **unconditional
   pass**. A bare "Update on your candidacy" from Greenhouse carries almost no
   vocabulary but matters enormously.
3. Job-board digest with no strong positive → drop.
4. Bulk header **and** marketing words **and** no strong positive → drop. The only
   rule that drops on negative evidence, and it requires *both* signals so
   bulk-sent ATS mail survives.
5. Positive phrase → pass. 6. Positive word → pass. 7. Otherwise drop.

**Two tuning decisions worth quoting:**

Only positive **phrases** count as strong evidence, never single words. "hiring"
and "recruiter" appear in every newsletter a job-seeker subscribes to, so a
single-word rule let marketing straight through. `"thank you for applying"` is
specific enough to trust.

**Job boards are separated from true ATS domains.** LinkedIn and Indeed send
digests; Greenhouse and Lever send mail about applications that exist. Only the
latter get the unconditional pass — otherwise Stage A gets flooded with "12 new
jobs for you" every morning.

**On the measured number:** the README originally claimed ~95%. Measured on a real
actively-job-hunting inbox it removed **50%** of a 30-day window — because half
that mail genuinely *was* job mail. The README was corrected. If asked, say that:
it's a better answer than a round number.

### 8.6 Classification — `lib/classify/`

**Stage A** (`prompts.ts` → `STAGE_A_SYSTEM`) sees sender, subject, snippet only.
Answers one boolean: is this about a job application *this person made*, or a
recruiter approaching them? Explicitly false for newsletters that merely *discuss*
hiring, job-board digests, non-job applications (conferences, grants, courses), and
personal mail that happens to mention an interview.

**Stage B** sees the body. Returns four fields:

```ts
{ category, company, jobTitle, confidence }
```

Categories: `CONFIRMATION`, `INTERVIEW_INVITE`, `REJECTION`, `OFFER`,
`RECRUITER_OUTREACH`, `IGNORE`.

**The prompt rules are where the real work is.** Three to be able to quote:

> **Read the outcome, not the vocabulary.** "We have decided to move forward with
> other candidates" is a REJECTION even though it says "move forward".

That's a deliberate trap in the test fixtures, and a naive keyword classifier gets
it exactly backwards.

> **A take-home exercise or coding challenge is INTERVIEW_INVITE** — it's a step
> forward, not a notification.

> **The company is the EMPLOYER, never the platform.** Never answer "Greenhouse" or
> "Lever". The employer is usually in the sender's display name or the subject.

Plus: use `null` rather than guessing, because a wrong company is worse than no
company — it attaches the email to the *wrong* application.

**`providers.ts` — one interface, seven providers.**

| Provider | Cost | JSON mode |
|---|---|---|
| Gemini (Google AI Studio) | free tier | `json_schema` |
| Groq | free tier | `json_object` |
| Cerebras | free tier | `json_schema` |
| OpenRouter | some free models | `json_object` |
| Hugging Face | small credit, then paid | `json_schema` |
| Ollama (local) | free, unlimited, offline | `json_schema` |
| Anthropic | ~$1.20/month at 20 emails/day | `json_schema` |

Six share one implementation because they all speak the OpenAI chat-completions
format. Only Anthropic has its own, because it uses a different SDK.

Four pieces of hard-won robustness in this file — all four are good answers to
"tell me about something that went wrong":

**Automatic JSON-mode downgrade.** Support varies by *model*, not just provider —
Groq accepts `json_schema` on some models and rejects it on
`llama-3.3-70b-versatile`. Rather than maintain a compatibility matrix that
silently rots, an unsupported format **downgrades one level and retries**:
`json_schema` → `json_object` → nothing. The prompts already ask for JSON, so the
weakest mode still works. **The Zod parse is the real gate either way** — below
`json_schema` a model can return well-formed JSON with an invented category, and
Zod is what stops that reaching the transition rules.

**`maxRetries: 0`.** Both SDKs retry **twice by default**, which compounds with
`withRetry`'s own attempts to as many as **nine requests per logical call**. That
triples the pressure on a rate-limited free tier while looking like one call — and
it's why a free-tier key can trip its per-minute cap almost immediately. Retry
lives in exactly one place.

**60-second timeout** (120 for local). The SDK default is 600 seconds, but the cron
route's `maxDuration` is 300. A single hung request would **outlive the function
that made it**, killing the batch with nothing recorded.

**A guard for the easy mix-up.** `CLASSIFIER_PROVIDER` and `CLASSIFIER_MODEL` sit
next to each other in `.env` and look alike. Put a provider name in the model slot
and the request goes to the *wrong* provider asking for a model named after the
right one — and the upstream error ("model 'gemini' does not exist") points nowhere
near the actual mistake. So it's caught with a message naming the fix.

### 8.7 Matching — `lib/match.ts`

The question: which application is this email about?

**A priority ladder, not a weighted score.** First signal that fires wins.

> A weighted sum lets a strong signal be diluted by a weak one, and that's exactly
> how mail ends up on the wrong application.

| Rung | Signal | Confidence |
|---|---|---|
| 1 | Same Gmail thread | **1.0** |
| 2 | Sender domain matches the saved posting URL | 0.95 |
| 3 | Exact company match | 0.9 |
| 4 | Fuzzy (trigram) match | 0.5 – 0.8 |

**Rung 1 — thread.** Absent from the original spec and the single most valuable
signal. One indexed lookup on `TimelineEvent.gmailThreadId`.

**Rung 2 — domain.** Skipped entirely for ATS and job-board senders: mail from
`greenhouse.io` says nothing about the employer, and matching on it would attach
every Greenhouse email to whichever application happens to have a Greenhouse URL.
Handles subdomains — `careers.techcorp.com` matches `techcorp.com`.

**Rung 3 — exact company, compared crosswise.** This is the subtle bit. Worked
example, incoming `"Tech Corp"` against a stored `"TechCorp, Inc."`:

```
              suffix-stripped    compact
incoming      "tech"             "techcorp"
stored        "techcorp"         "techcorpinc"
```

stripped-vs-stripped misses. compact-vs-compact misses. **incoming.compact against
stored.stripped** is what identifies them as one company. So all four combinations
are checked, not just like-for-like.

**Rung 4 — fuzzy, in Postgres.** `similarity()` from `pg_trgm`, `GREATEST()` over
the same four combinations, floor of **0.45**. It runs in the database because
that's where the trigram index lives — doing it in JavaScript would mean loading
and scoring every row.

**Fuzzy confidence tops out at 0.8, below the 0.85 auto-apply threshold. So a
fuzzy-only match is *always* confirmed by a human.** Verified against real seeded
data: `"northwind solutions"` scores 0.407 against `"northwind systems"` — under
the floor, but only by 0.043. That margin is precisely why fuzzy alone is never
trusted to act.

**Ambiguity is handled, not papered over.** Several applications at the same
company are separated by job-title overlap (Jaccard — shared words over total
words), and only when there's a **clear gap of 0.15**. Two roles scoring 0.6 and
0.58 is not a decision, so it goes to the review queue rather than picking
arbitrarily.

### 8.8 Deciding — `lib/transitions.ts`

The file's own comment says it best:

> This is the most dangerous code in the app: it is the only thing that changes an
> application's status without a human clicking anything. A bug here does not throw
> — it silently rewrites the record you care most about.

Hence: a **pure function** over small enums, and 34 tests. *(Pure = same input
always gives the same output, no database, no clock, no network. That's what makes
it exhaustively testable.)*

**Confidence is combined with `Math.min`, not an average:**

> A rock-solid match on a badly-extracted company name is still wrong. Averaging
> lets one strong signal hide a weak one.

**Two thresholds:**

- **0.85** to change a status the pipeline itself last set
- **0.92** to change a status a *human* last set

That second number is the interesting one. The spec said *"manual edits always
override auto-sync"*. Taken literally, one manual touch freezes an application
forever — you set INTERVIEWING on Monday and the app ignores Thursday's rejection.
And since the rank rule already blocks *any* backward move regardless of who set
the status, a literal reading would leave `statusSource` gating nothing at all.
Raising the bar instead gives it real teeth: if you cared enough to set it by hand,
the pipeline should be more certain before touching it.

**The rules, in order — first match wins:**

| # | Condition | Action |
|---|---|---|
| 0 | Category is `IGNORE` | `IGNORE` |
| 1 | **Backfill** | `REVIEW` — never act on the first import |
| 2 | Category `UNKNOWN` | `REVIEW` |
| 3 | `RECRUITER_OUTREACH` | `LOG_ONLY` |
| 4 | Already `REJECTED` | `REVIEW` |
| 5 | **Rejection against an `OFFER`** | `REVIEW` — **at any confidence** |
| 5b | Reopening a rejection (human only) | `APPLY` |
| 6 | Rejection otherwise | `APPLY` if confident |
| 7 | Forward move on the spine | `APPLY` if confident |
| 8 | Sideways or backward | `LOG_ONLY` |

**Rule 5 is the one to lead with:**

> A rejection never automatically overwrites an offer, at any confidence.
> Realistically it's a second role at the same company, or the matcher picking the
> wrong company. Overwriting an offer is the single most destructive thing this
> pipeline can do, on the row that matters most. A wrongly-applied rejection
> destroys information the user cares about most; a missed one costs a click.

**Rule 1** — the backfill hold: the first sync runs against an *empty* application
list, so every match it produces is the least trustworthy the system will ever
make. It's also the user's first impression, which should be "look what I found"
rather than 40 half-guessed rows.

**Rule 8** — backward moves are logged, never applied, so the user can see the
email was read and understood rather than wondering if it was missed.

**`humanConfirmed`** drops the gates that restrain *automation* — thresholds,
backfill hold, offer escalation — because all three answer "should the robot act
alone?", which no longer applies. **But it keeps the rank rule**, because that's
about data integrity, not trust: a confirmed confirmation email still must not drag
INTERVIEWING back to APPLIED.

### 8.9 Writing — `lib/apply.ts`

Four functions: `applyStatusChange`, `logMatchedEvent`, `createApplicationFromEmail`,
`queueForReview`.

**One write path, used by both the sync and the review queue.** There is exactly
one function that moves a status and exactly one that writes a timeline event,
whether the decision came from the classifier or from a person clicking Confirm.

> The alternative — a separate "just apply it" path in the review action — would
> mean two places that mutate status, which is exactly how two paths drift apart.

Every status change is a transaction: update the row **and** write the timeline
event, together or not at all. The timeline event always records
`source: 'EMAIL'` — the *evidence* was an email even when a person made the call.
And it always records the thread id, which is what makes the **next** email in that
conversation match instantly.

### 8.10 Orchestrating — `lib/sync.ts`

Ties it together. Key parts:

**The skip query** is `outcome: { not: 'ERROR' }`. Settled outcomes are skipped;
`ERROR` rows are deliberately **not**, because those are transient failures that
must be reattempted.

**ERROR rows are re-enumerated explicitly**, because un-skipping them isn't enough:
incremental enumeration only returns what's *new* since the bookmark, so a message
that failed earlier now sits behind it and would never be offered again.

**Retried messages are treated as backfill** — routed to review, never
auto-applied. Two independent reasons: retries are usually from the original
backfill window and `backfillCompletedAt` is set by then; and a message that
already failed classification once is precisely the kind to ask about rather than
act on.

**A 250ms gap between messages.** Each message can make two model calls, and free
tiers limit *tokens* per minute as well as requests. Without pacing, a large
backfill throttles itself part-way through.

**Users are synced sequentially, not in parallel** — parallel users would multiply
rate-limit pressure for no benefit at this scale.

**A revoked grant breaks the loop early** rather than burning the whole batch
discovering that every remaining message fails identically.

**`app/api/cron/sync/route.ts`** — the endpoint:

- `maxDuration = 300` seconds, because the backfill can process 300 messages
- Bearer token compared with `safeCompare`
- **Fails closed:** an unset `CRON_SECRET` means locked, not open. *This endpoint
  reads mailboxes.*
- Email addresses and user ids are **stripped** from the response — cron logs are
  not the place for user identifiers

### 8.11 Retry — `lib/retry.ts`

Exponential backoff with **full jitter** — a random point in `[0, delay]` rather
than a fixed wait. Jitter matters more than it looks: a cron that processes a batch
retries many messages at once, and without jitter they all back off on the same
schedule and hammer the API in synchronised waves.

**It honours the server's `Retry-After`.** A rate limiter knows exactly how long
its window has left; guessing means either waiting too long or — far worse —
retrying too early and burning an attempt. It reads `retry-after-ms`, then
`retry-after`, then falls back to parsing `"try again in 24.5s"` out of the message,
because some providers put the wait *only* there.

**It rethrows the original error, never a wrapper.** This is the most important
line in the file, and §12 explains why.

Only 429, 408, 409 and 5xx are retried. Any other 4xx is a request the server will
reject identically next time.

---

## 9. Security

Have this list ready — it's a strong close to any walkthrough.

| Concern | How it's handled |
|---|---|
| Gmail access | `gmail.readonly`. Cannot send or delete. Enforced by Google. |
| Refresh token at rest | AES-256-GCM, three columns, key validated strictly |
| Email bodies | Fetched into memory, sent to the classifier, **never written to the database** |
| Cron endpoint | Bearer token, constant-time compare, **fails closed** |
| OAuth CSRF | 32 random bytes in an httpOnly cookie, constant-time compare, missing cookie = failure |
| Timing attacks | `timingSafeEqual` for both the cron secret and OAuth state |
| Session revocation | Database sessions, so revoking takes effect immediately |
| Multi-tenant isolation | Every query scoped by `userId` via `findFirst`, so another user's id is *not found* |
| Secrets in git | `.env`, `client_secret_*.json` and `generated/` all gitignored — verified against the pushed remote |
| Error messages | Every decrypt failure returns the same message; nothing about *why* leaks |
| Log hygiene | User ids and email addresses stripped from cron output |

---

## 10. Tests

**253 tests, 12 files, ~1.4 seconds.**

| File | Covers |
|---|---|
| `transitions.test.ts` | The status rules — the heaviest coverage, and rightly so |
| `classify.test.ts` | Provider selection, JSON downgrade, retry/timeout config |
| `match.test.ts` | All four rungs, crosswise comparison, ambiguity |
| `normalize.test.ts` | Suffix stripping, both forms, the all-suffix edge case |
| `email-body.test.ts` | HTML→text, quoted replies, truncation |
| `crypto.test.ts` | Round-trip, tampering, bad keys, constant-time compare |
| `prefilter.test.ts` | Every rule, plus the marketing traps |
| `retry.test.ts` | Backoff, jitter, `Retry-After`, **and that errors aren't wrapped** |
| `enumerate.test.ts` | All three paths including cursor expiry |
| `ghosted.test.ts` | The calculation and its boundaries |
| `actions.integration.test.ts` | CRUD against **real Postgres** |
| `review.integration.test.ts` | The queue against **real Postgres** |

**Why real Postgres and not mocks?** The matcher depends on `pg_trgm` similarity
scores, and no mock reproduces those faithfully. A fake would prove the tests pass,
not that the matching works.

`test/fixtures/emails.ts` holds realistic emails including the deliberate traps —
the "move forward with other candidates" rejection, and a marketing email stuffed
with recruiting vocabulary.

---

## 11. The seven decisions to have ready

Interviewers ask "why did you do it that way?". These seven are the answers.

**1. No `GHOSTED` in the enum.** Ghosting is the absence of events. Nothing could
ever set it. Calculated, so it needs no cron to set and no logic to un-set.

**2. Two company columns.** One form cannot unify both
`"Globex Corporation" ≈ "Globex"` and `"Tech Corp" ≈ "TechCorp"`. Compared
crosswise, all four combinations.

**3. A rejection never auto-overwrites an offer, at any confidence.** Asymmetric
cost: a wrong rejection destroys what the user cares most about; a missed one costs
a click.

**4. A priority ladder, not a weighted score.** A weighted sum lets a weak signal
dilute a strong one, which is how mail lands on the wrong application.

**5. The bookmark advances only after the whole batch succeeds.** Otherwise a
mid-batch crash makes the remaining messages permanently invisible.

**6. `min()` for confidence, not average.** A perfect match on a wrong company name
is still wrong.

**7. The idempotency ledger.** Gmail's history overlaps, Vercel retries crons, and
deploys re-run batches. Without it, one email costs three model calls and writes
three timeline events.

---

## 12. Bugs found and fixed

**Do not skip this section.** "Tell me about a bug you found" is the most common
question, and these are all genuine — found by testing, not by guessing.

### The retry wrapper that would have killed sync permanently

The worst one, and the best story.

`withRetry` originally wrapped failures in a `RetryExhaustedError` carrying the
cause. Looks tidy. It **destroyed the HTTP status code**.

`isHistoryExpired()` detects an expired Gmail bookmark by checking for a 404. With
the status hidden inside a wrapper, that check could never be true. So the
cursor-expiry fallback — the thing that makes sync survive Google's one-week
history window — **could never fire**.

The consequence: leave the app idle for a week, and sync dies permanently. No
error, no alert, it just silently stops working.

The fix is one line — rethrow the original error — plus a regression test asserting
that the exact error object comes back out. And a comment in the file explaining
why, so nobody "tidies" it again.

The lesson to state: *retry is plumbing, and plumbing must be transparent to what
passes through it.*

### `"Tech Corp"` didn't match `"TechCorp"`

`corp` is a stripped suffix, so `"Tech Corp"` normalised to `"tech"` while
`"TechCorp"` stayed `"techcorp"`. Two spellings of one company, never matching.

Fixed with the `companyCompact` column, crosswise comparison, and a migration.

**The honest part:** I'd earlier claimed this path was verified in psql. It wasn't —
that test used a string the app never actually produces. Worth saying out loud if
asked, because "I re-checked my own verification and found it hollow" is a better
answer than a clean story.

### 24 emails permanently orphaned

Transient 429 rate limits were recorded as a settled `REVIEW` outcome. Two things
then conspired:

1. The idempotency skip saw a settled outcome and blocked any retry
2. Retried messages sit *behind* the Gmail bookmark, so they'd never be
   re-enumerated anyway

24 emails silently lost. Fixed with three changes: an `ERROR` outcome distinct from
`REVIEW`, an `attempts` column to bound retries at 5, and explicit re-enumeration
of failed messages.

### The fix that created a second bug

Once retries worked, they bypassed the backfill hold — `backfillCompletedAt` was
set by retry time, so backfill-window messages went through normal incremental
handling and **auto-created 6 applications** that the rule existed to prevent.

Fixed by treating every retried message as backfill.

Good thing to volunteer: *the fix for one bug introduced another, and only a
second look caught it.*

### The prefilter let marketing through

Generic single words — "hiring", "recruiter" — satisfied the positive check and
rescued obvious marketing. And job boards were getting the ATS unconditional pass,
flooding Stage A with digests.

Fixed: only positive *phrases* count as strong evidence, and job boards separated
from true ATS domains.

### SDK retries compounding

The SDK's default `maxRetries: 2` multiplied with `withRetry`'s attempts to nine
requests per logical call — tripling pressure on a rate-limited free tier while
looking like one call. And the SDK's 600-second timeout outlived the cron's
300-second limit, so a hung request could kill a batch with nothing recorded.

Fixed to `maxRetries: 0` and 60 seconds, with regression tests.

### The Postgres driver in the browser bundle

A client component imported a status label → which pulled in the query module →
which pulled in `lib/db.ts` → which dragged `pg` into the browser bundle and broke
`next build`. Fixed by splitting `lib/application-display.ts` out from
`lib/applications.ts`.

### My own diagnostic lied

The pipeline diagnostic counted an API error as a "Stage A miss" and then excluded
it from the outcome tally — reporting a clean bill of health on a run that had
actually failed. Fixed to track `errored` separately.

Lesson: *a diagnostic that can't fail honestly is worse than no diagnostic.*

### Two smaller ones

- `htmlToText` collapsed blank lines *before* trimming each line, so
  whitespace-only lines didn't look blank to the collapse
- `truncate` used `>` where `>=` was needed, severing a word at an otherwise
  perfectly good boundary

---

## 13. Weaknesses — answer these honestly

Being able to critique your own project reads as seniority. Being unable to reads
as inexperience.

**Intermediate commits aren't individually buildable.** They're
dependency-ordered so the history reads forward, but Next.js typed routes mean an
early commit whose layout links to a page added three commits later fails
typecheck. Making every commit build would mean rewriting files per-commit — churn
that would distort the history rather than clarify it. This is stated in the plan
rather than left to be discovered.

**No CI yet.** The integration tests need a Postgres service container with
`pg_trgm` and migrations applied, so it's real work rather than a two-line file.
Next on the list.

**No screenshots in the README.** Genuinely the weakest thing about the repo for a
visual product.

**Single-tenant scale assumptions.** `findMatch` loads *all* the user's
applications into memory on every email. Fine at tens; wrong at tens of thousands.
The fuzzy query is already indexed, so the fix would be pushing the exact-match
check into SQL too.

**Sequential user sync won't scale.** One user's rate limit stalls everyone behind
them. A real deployment would need a job queue.

**The 18 `UNKNOWN` review items** in the current data are Groq rate-limit
casualties, not classifier failures — visible proof the `ERROR`/retry path is
doing its job, but still unresolved.

**Not built:** kanban board, charts, URL-synced filters, dark mode, contacts,
interview dates. Deliberately deferred — the substrate was kept thin so the
pipeline could be deep, and that trade-off was chosen explicitly rather than run
out of time.

---

## 14. Running it

```bash
cp .env.example .env      # then fill it in
npm install               # postinstall runs `prisma generate`
npm run db:migrate        # create the tables
npm run db:seed           # optional test data
npm run dev
```

### Environment variables

| Variable | For |
|---|---|
| `DATABASE_URL` | Postgres (pooled) |
| `DIRECT_URL` | Postgres direct — migrations only |
| `AUTH_SECRET` | Session signing |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Google OAuth |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `CRON_SECRET` | Protects the sync endpoint |
| `CLASSIFIER_PROVIDER` | `gemini` / `groq` / `ollama` / … |
| One provider key | e.g. `GROQ_API_KEY` |

Tunable: `BACKFILL_DAYS` (30), `GHOSTED_AFTER_DAYS` (30),
`SYNC_MESSAGE_GAP_MS` (250).

### Commands

| Command | Does |
|---|---|
| `npm test` | 253 tests |
| `npm run check:google` | Is Google OAuth configured? |
| `npm run check:gmail` | Is a mailbox connected, with a real refresh token? |
| `npm run check:classifier` | Run the hard fixtures through the live provider |
| `npm run pipeline:dry-run` | Whole funnel, no writes |
| `npm run db:studio` | Browse the database |

The four `check:` scripts exist because **every failure in this system is remote** —
an OAuth misconfiguration, a provider rejecting a response format, a connection
with no refresh token. Each checks one link in the chain and reports what's wrong,
instead of throwing a stack trace from three layers down.

---

## 15. Interview drill

Cover the answers. If you can't answer one, reread that section.

**Architecture**

1. Walk me through what happens to one email, start to finish.
2. Why a funnel? What would break if you classified everything?
3. Why does the bookmark only move after the whole batch?
4. Why is there a `ProcessedMessage` table?
5. What's in `lib/` and what's in `app/`, and why that direction?

**Data modelling**

6. Why is there no `GHOSTED` status?
7. Why two normalised company columns? Give the worked example.
8. Why is `lastActivityAt` denormalised?
9. What is `statusSource` for?

**The hard logic**

10. Walk me up the matching ladder. Why a ladder, not a score?
11. Why does fuzzy matching cap at 0.8?
12. Why `min()` for confidence and not an average?
13. What happens when a rejection arrives for an application you have an offer on?
14. What does `humanConfirmed` switch off — and what does it deliberately keep on?
15. Why 0.92 for manual rows, when the spec said manual always wins?

**Security**

16. Why AES-GCM rather than CBC?
17. Why three columns for one token?
18. Why is `prompt=consent` necessary?
19. What happens if `CRON_SECRET` isn't set?
20. Why constant-time comparison?
21. Where are email bodies stored? (Trick — nowhere.)

**Judgement**

22. Tell me about a bug you found. *(Lead with the retry wrapper.)*
23. Tell me about a fix that caused another bug.
24. What would you do differently?
25. What doesn't scale?
26. Why did you skip the kanban board?

---

*Guide to the codebase at `github.com/abdullahharoon-dev/jobpulse`. If the code and
this document ever disagree, the code is right — fix the document.*
