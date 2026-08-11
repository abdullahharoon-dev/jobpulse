# JobPulse

A job application tracker that updates itself from your Gmail.

Instead of remembering to move a card after every email, JobPulse reads your mail
(read-only), works out which email is about which application, and either updates
the status or asks you. Message bodies are never stored.

```
enumerate → already seen? → headers → prefilter → Stage A → Stage B
          → match → decide → apply / ask you → record
```

Each step is cheaper than the one after it, so the expensive steps see very little
traffic. The prefilter drops mail for zero API calls and zero tokens — how much
depends on the inbox. On a general mailbox it removes the overwhelming majority;
measured on an actively job-hunting one it removed 50% of a 30-day window, because
half that mail genuinely *was* job mail.

---

## Build notes

Built solo over a focused two-day sprint (6–7 August 2026) — the commit history
reflects that honestly. The speed isn't the interesting part; the decisions are.
Most of the time went into the ones documented under
[Architecture decisions](#architecture-decisions) below: why `GHOSTED` is
deliberately absent from the schema, why company names are stored in two forms, why
a rejection never auto-overwrites an offer, and why the sync cursor only advances
once a whole batch has succeeded.

## Running it

```bash
cp .env.example .env      # then fill it in — see below
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

### Environment

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Neon **pooled** connection, used at runtime |
| `DIRECT_URL` | Neon **direct** connection, used by migrations only — DDL and advisory locks need a stable session |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Google OAuth client |
| `CLASSIFIER_PROVIDER` | `huggingface` or `anthropic`. Omit to auto-detect from whichever key is set |
| `HF_TOKEN` / `HF_MODEL` | Hugging Face classification. Free tier available |
| `ANTHROPIC_API_KEY` | Anthropic classification, the alternative provider |
| `TOKEN_ENCRYPTION_KEY` | 32 bytes base64. Rotating it makes every stored Gmail token undecryptable — users must reconnect. No recovery path, by design |
| `CRON_SECRET` | Bearer token the sync route requires |
| `GHOSTED_AFTER_DAYS` | Days of silence before an application displays as Ghosted (default 30) |
| `BACKFILL_DAYS` | How far back the first sync looks (default 30) |

### Google Cloud setup

1. Create a project, enable the **Gmail API**.
2. OAuth consent screen: External, in **Testing** mode, add yourself as a test user.
3. Scopes: `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/gmail.readonly`.
4. Credentials → OAuth client (Web). Two redirect URIs, because login and the Gmail
   grant are separate flows:
   - `http://localhost:3000/api/auth/callback/google`
   - `http://localhost:3000/api/gmail/callback`

### Useful commands

```bash
npm test                   # full suite
npm run db:studio          # inspect rows while tuning the classifier
npm run pipeline:dry-run   # run the fixture corpus through the funnel — no Gmail, no LLM
npm run check:google       # validate the OAuth client without opening a browser
npm run check:gmail        # verify a stored Gmail token decrypts; prints no secrets
npm run check:classifier   # run both classifier stages against real fixtures
```

`pipeline:dry-run` prints the decision for every fixture email. It is the fastest
way to see the effect of a rule change across every hard case at once.

---

## Architecture decisions

### Ghosted is calculated, never stored

Every other status can come from an email. No company ever writes to say they have
decided to ignore you, so nothing in the pipeline could ever set `GHOSTED` — which
is why it is **absent from the database enum** and computed at read time from
`status = APPLIED` and `lastActivityAt`.

Stored, it would need a nightly cron to set it and un-ghosting logic for when a
reply finally arrives six weeks later. Calculated, it needs neither: when an email
lands, `lastActivityAt` moves and the row simply stops being ghosted.

### Prisma over Drizzle

The matcher needs `pg_trgm` similarity queries, so raw SQL was unavoidable either
way, and Drizzle handles that more gracefully. What decided it was debugging: you
spend hours reading `ReviewItem` and `TimelineEvent` rows while tuning the
classifier, and Prisma Studio makes that a click. `schema.prisma` also reads well
to someone reviewing the repo.

Note this is **Prisma 7**, which differs from most examples online: the
`prisma-client` generator with an explicit `output`, the datasource URL in
`prisma.config.ts` rather than the schema, and a required driver adapter.

### Neon over Supabase, and Auth.js over Supabase Auth

The deciding requirement was OAuth. Gmail access is requested as a *second* consent
grant, and the raw refresh token has to reach our own code to be encrypted and
stored. Auth.js hands over the token response; fighting a managed auth layer for it
would have been the worst part of the build. Supabase Storage and Realtime were
never needed, so its main draw was dead weight.

### The Gmail History API, not a keyword query

`history.list` from a stored cursor returns exactly what changed, covers **all
labels** — which matters, because rejections routinely get auto-filtered into
Promotions or archived before you see them — and hands back the same cursor that
Pub/Sub push provides. Upgrading to push later is "delete the cron, keep the
handler" rather than a rewrite.

A keyword query (`q=(interview OR rejected OR …)`) fails in a way you never notice:
you simply never learn about the rejection whose subject was "Update on your
candidacy". That exact email is in the fixture corpus.

**An expired cursor is normal operation, not an error.** Google keeps about a week
of history, so being away for ten days expires it every time. The code catches
404/410 specifically and falls back to a timestamp query, overlapping a day so
nothing slips through the gap.

### Two company forms, compared crosswise

Matching needs `Globex Corporation` ≈ `Globex` **and** `Tech Corp` ≈ `TechCorp`. No
single normalisation does both: the first needs the legal suffix *stripped*, and
stripping turns the second into `tech`, which matches nothing.

So each application stores two forms — suffix-stripped (`companyNormalized`) and
suffix-preserving, whitespace-free (`companyCompact`) — and the matcher compares
them **crosswise**. Worked example, `Tech Corp` against a stored `TechCorp, Inc.`:

```
incoming   stripped="tech"      compact="techcorp"
stored     stripped="techcorp"  compact="techcorpinc"
```

Like-for-like misses both times; `incoming.compact` against `stored.stripped` is
what identifies them as one company.

### Thread matching is the strongest signal

Not in the original spec, and it carries a large share of real traffic. An
interview invite is nearly always a reply inside the confirmation's thread, so
storing `gmailThreadId` on timeline events identifies the application outright —
one indexed lookup, no company extraction, nothing to get wrong. It is right even
when extraction is wrong, which no other signal can claim.

The matcher is a **priority ladder, not a weighted sum**: thread → posting domain →
exact company → fuzzy company. A strong signal diluted by a weak one is how mail
ends up on the wrong application.

### Confidence is the minimum, not the average

`min(matchConfidence, llmConfidence)`. A rock-solid match on a badly-extracted
company name is still wrong, and averaging would let one strong signal hide a weak
one. A fuzzy-only match is also capped below the auto-apply threshold by design, so
it can suggest but never act.

### Why a rejection never auto-overwrites an offer

The spec said "a rejection email always wins". Taken literally, a fuzzy company
match could demote your `OFFER` to `REJECTED` unattended — the most destructive act
available, on the row you care most about. Realistically it means a second role at
the same company, or the matcher picked the wrong company.

So that one case escalates to the review queue at **any** confidence. Everywhere
else, rejections do win.

### "Manual edits always override auto-sync", made implementable

Read literally, one manual touch freezes an application forever: you set
`INTERVIEWING` on Monday and the app ignores Thursday's rejection. And since
nothing ever moves backward regardless of who set the status, a literal reading
would leave `statusSource` gating nothing at all.

It has teeth a different way: a manually-set status raises the auto-apply bar from
**0.85 to 0.92**. If you cared enough to set it by hand, the pipeline should be more
certain before touching it.

### What human confirmation overrides — and what it doesn't

Confirming from the review queue calls the *same* `decide()` rules and the *same*
write helpers as auto-sync, with `humanConfirmed: true`. That drops the gates which
restrain **automation** — confidence thresholds, the backfill hold, the
rejection-over-offer escalation — because all three answer "should the robot act
alone?", a question that no longer applies.

It does **not** drop the rank rule, which is about data integrity rather than trust:
a confirmed confirmation email still must not drag `INTERVIEWING` back to `APPLIED`.
Keeping that distinction inside `decide()` is what stops the two paths drifting
apart.

### The first sync is deliberately untrusting

On first connect your application list is empty, so **every** email looks like "no
match → auto-create". Left alone, connecting Gmail would spawn forty half-guessed
rows at the moment the system knows least.

Instead the backfill routes everything to the review queue and creates nothing.
That turns the riskiest moment into the app's best demo: "here's what I found in
your last 30 days — tick the real ones."

### `ProcessedMessage`, the idempotency ledger

Also not in the spec, and load-bearing. Gmail's history feed overlaps between polls,
Vercel retries failed crons, and a deploy mid-sync re-runs a batch. Without this
table one rejection email gets classified three times, costs three LLM calls, and
writes three timeline events.

It is also what makes **the cursor advance only after the whole batch succeeds**
safe. Advancing per-message and then timing out would make the skipped messages
permanently invisible — Gmail never mentions them again.

### Retry is transparent to the errors passing through it

An earlier version wrapped failures in a `RetryExhaustedError`. That silently broke
cursor recovery: `isHistoryExpired()` branches on HTTP status, and wrapping hid the
404, so the fallback never fired and sync would have died permanently after a week
of inactivity. Caught by a test; the original error is now always rethrown
unchanged.

### Presentation split from queries

`lib/application-display.ts` holds labels and formatters; `lib/applications.ts`
holds the queries. They were one file until a client component imported a single
status label and dragged `lib/db.ts` — and the `pg` driver — into the browser
bundle, breaking the build. Nothing about a status label needs a database.

### Privacy, concretely

- Login requests `openid email profile`. Gmail is a **separate** consent step you can
  skip entirely.
- Scope is `gmail.readonly`. Sending or modifying mail is not technically possible.
- Stored: sender, subject, Gmail's own snippet, date, message and thread ids, and
  the classification result.
- **Never stored:** message bodies. A body is fetched only when Stage B is about to
  read it, lives in memory for one request, and is never logged. Attachments are
  never downloaded.
- Refresh tokens are AES-256-GCM encrypted. GCM is authenticated, so a tampered
  value fails loudly rather than being used.
- Disconnecting deletes the token **and** revokes the grant at Google, so the app
  disappears from your account permissions too.

### The classifier is pluggable

`lib/classify/` splits into three pieces: `prompts.ts` (schemas and system
prompts), `providers.ts` (one implementation per provider), and `index.ts` (the
two-stage funnel). The pipeline imports only the funnel, so it neither knows nor
cares which provider ran.

That split exists because the prompt rules are the expensive part. The
"move forward with other candidates" trap and the never-answer-Greenhouse rule
took iteration to get right, and they are provider-independent — swapping models
should change cost and latency, never behaviour.

**One real difference between the two.** Anthropic's structured outputs *guarantee*
schema conformance, which is why the original spec's "parse failure → retry →
review queue" path became a formality. On Hugging Face the guarantee depends on
the model and the upstream provider the router picks, so `extractJsonObject()`
salvages JSON from markdown fences and reasoning-model `<think>` preambles, and
the Zod parse becomes load-bearing again. A model that returns an invented
category is caught there rather than reaching the transition rules.

`npm run check:classifier` runs both stages against the corpus's hardest cases and
reports what your model actually got right. Worth running after any model change —
a weaker model doesn't corrupt data, because low confidence routes to the review
queue, but it does mean more manual confirming.

### Cost

On Anthropic (Claude Haiku 4.5) a fully-classified email costs roughly $0.002 —
about **$1.20/month** at twenty job emails a day. On Hugging Face the free tier
covers a personal job search outright.

Either way the two-stage design still earns its place: the prefilter drops mail
before any request is made — half of an actively job-hunting inbox, and far more of
an ordinary one — so the paid tier only ever sees plausible candidates.

---

## Tests

```
npm test
```

Concentrated where a bug is silent and expensive rather than spread evenly:

| Area | Why |
| --- | --- |
| `lib/transitions.ts` | Exhaustive over all 1120 combinations. The only code that changes a status with nobody watching |
| `lib/match.ts` | Against real Postgres — the fuzzy signal is a `pg_trgm` query, so mocking it would test a fake |
| `lib/gmail/prefilter.ts` | A 15-email fixture corpus including the near-misses a keyword filter waves through |
| `lib/gmail/enumerate.ts` | The three cursor paths, especially expiry recovery |
| `lib/crypto.ts` | Round-trip, tamper detection, key rotation |
| Server actions | The transaction invariant: every mutation writes a timeline event **and** moves `lastActivityAt`, or neither |
| Review actions | That confirmation overrides the automation gates but not the integrity one |

### Local development without Google credentials

`DEV_AUTH_BYPASS=1` signs you in as the seed user. It is double-gated — it also
requires a non-production `NODE_ENV` — so the branch is dead code in a production
build. It exists so the UI can be built against seeded data before a Google Cloud
project exists, rather than switching the whole app to JWT sessions to accommodate a
fake credentials provider.

---

## Not built yet

Deliberately deferred, in rough priority order: kanban board with dnd-kit, Recharts
stats dashboard, URL-synced table filters, loading skeletons, dark mode, contacts and
interview dates. Then Gmail push via Pub/Sub — the sync is already shaped so that
swap is "delete the cron".
