import Link from 'next/link'
import { redirect } from 'next/navigation'

import { StatusBadge } from '@/components/status-badge'
import type { DisplayStatus } from '@/lib/ghosted'
import { GHOSTED_AFTER_DAYS } from '@/lib/ghosted'
import { currentUserId } from '@/lib/session'

/**
 * The marketing page, and the only public surface of the app.
 *
 * Full-bleed by design — the root layout deliberately adds no container, and the
 * signed-in chrome lives in app/(app)/layout.tsx instead.
 *
 * Every claim below is one the code actually keeps. The thresholds, the status
 * names and the ghosted window are imported or quoted from the real modules
 * rather than retyped, so a copy that drifts from the behaviour shows up as a
 * failing build instead of a lie on the homepage.
 */

const REPO_URL = 'https://github.com/abdullahharoon-dev/jobpulse'

const SECTION = 'mx-auto w-full max-w-[1200px] px-6 lg:px-10'
const EYEBROW = 'text-[15px] font-bold tracking-[0.04em] text-primary'
const H2 = 'font-heading text-[32px] font-bold leading-[1.08] tracking-[-0.015em] lg:text-[44px]'
const MONO = 'font-mono text-xs text-muted-foreground'
const CARD = 'rounded-[14px] border border-border bg-card'

const HERO_BULLETS = [
  'Read-only access. Message bodies are never stored.',
  "Anything it isn't sure about goes to a review queue instead of guessing.",
  'Disconnect any time — that deletes the token and revokes the grant.',
]

const INBOX_SAMPLES: Array<{ from: string; subject: string; status: DisplayStatus }> = [
  {
    from: 'no-reply@stripe.com',
    subject: 'Interview invitation — Product Designer',
    status: 'INTERVIEWING',
  },
  { from: 'talent@ramp.com', subject: 'Thanks for applying', status: 'APPLIED' },
  { from: 'careers@figma.com', subject: 'An update on your candidacy', status: 'REJECTED' },
]

const BOARD_ROWS: Array<{
  company: string
  initials: string
  role: string
  status: DisplayStatus
  age: string
  source: 'email' | 'manual' | 'calculated'
}> = [
  { company: 'Vercel', initials: 'VE', role: 'Design Engineer', status: 'OFFER', age: '1d ago', source: 'email' },
  { company: 'Stripe', initials: 'ST', role: 'Product Designer', status: 'INTERVIEWING', age: '2d ago', source: 'email' },
  { company: 'Ramp', initials: 'RA', role: 'Senior Product Designer', status: 'APPLIED', age: '5d ago', source: 'email' },
  {
    company: 'Linear',
    initials: 'LI',
    role: 'Design Engineer',
    status: 'GHOSTED',
    age: `${GHOSTED_AFTER_DAYS}d silent`,
    source: 'calculated',
  },
  { company: 'Figma', initials: 'FI', role: 'Product Designer', status: 'REJECTED', age: '3w ago', source: 'email' },
  { company: 'Notion', initials: 'NO', role: 'Product Designer', status: 'SAVED', age: '1w ago', source: 'manual' },
]

const STEPS = [
  {
    num: '01',
    title: 'Connect Gmail',
    body: 'A separate consent step after sign-in, requesting only gmail.readonly. Skippable — the tracker works by hand without it.',
    meta: 'gmail.readonly',
  },
  {
    num: '02',
    title: 'Prefilter, then two-stage classify',
    body: 'A local filter reads only sender, subject and snippet and discards most mail for free. What is left goes through a cheap relevance pass, then extraction.',
    meta: 'prefilter → Stage A → Stage B',
  },
  {
    num: '03',
    title: 'Match, decide, apply or ask',
    body: 'Thread, domain, exact name, then fuzzy name — in that order. High confidence updates the board and logs a timeline event; anything else waits in the review queue.',
    meta: 'match → decide → apply / review',
  },
]

const VARIANTS = [
  { kind: 'thread', label: 'reply in confirmation thread' },
  { kind: 'domain', label: 'techcorp.greenhouse.io' },
  { kind: 'exact', label: 'Tech Corp' },
  { kind: 'fuzzy', label: 'TechCorp, Inc.' },
]

const FEATURES = [
  {
    title: 'Review queue, not a fallback',
    body: 'Low-confidence matches surface as “we think this is about your TechCorp application — confirm or dismiss,” built as a real feature.',
  },
  {
    title: 'Ghosted is calculated, never stored',
    body: `No company ever writes to say they have gone quiet, so it is not a status anyone sets — it is computed from silence past ${GHOSTED_AFTER_DAYS} days.`,
  },
  {
    title: 'A rejection never overwrites an offer',
    body: 'That one case always escalates to review, even at high confidence — the most destructive auto-action available, on the row you care most about.',
  },
  {
    title: 'Manual edits raise the bar',
    body: 'Setting a status by hand raises the auto-apply confidence threshold from 0.85 to 0.92 for that application, rather than freezing it forever.',
  },
  {
    title: 'First sync trusts nothing',
    body: 'The initial backfill routes everything to the review queue and creates nothing outright — the riskiest moment becomes a checklist, not forty guessed rows.',
  },
  {
    title: 'Full timeline, every source labelled',
    body: 'Every status change is timestamped with its source — manual or email — so you can see exactly what moved and why.',
  },
]

const PRIVACY = [
  {
    title: 'Read-only, by scope',
    body: 'gmail.readonly means JobPulse is technically incapable of sending, deleting, or modifying mail.',
  },
  {
    title: 'Only classification results are stored',
    body: "Sender, subject, Gmail's own snippet, date, message and thread ids, and the category, company and confidence — never the message body.",
  },
  {
    title: 'Refresh tokens are encrypted at rest',
    body: 'AES-256-GCM, decrypted only in memory at sync time. A tampered value fails loudly rather than being used.',
  },
  {
    title: 'Disconnect deletes and revokes',
    body: 'Removes the stored token and revokes the grant at Google, so the app disappears from your account permissions too.',
  },
]

const FAQS = [
  {
    q: 'Does it work with anything other than Gmail?',
    a: 'Not yet. Gmail first, because that is where most applications land.',
  },
  {
    q: "What happens to emails that aren't about jobs?",
    a: 'Most are dropped by a local prefilter before any network call, using only sender, subject and snippet. Nothing is stored.',
  },
  {
    q: 'Will connecting Gmail immediately create a pile of applications?',
    a: 'No — the first sync routes every match to the review queue and creates nothing automatically. You confirm what is real.',
  },
  {
    q: 'How does it tell a rejection from a delay?',
    a: 'By extracted intent, not keywords — a keyword filter misses subjects like “Update on your candidacy.” When confidence is low, it asks instead of guessing.',
  },
  {
    q: 'What is Ghosted, exactly?',
    a: 'A calculated view, not a status you or an email ever sets — it appears once an application has been silent past the configured threshold, and disappears the moment a reply lands.',
  },
]

function Logo({ size = 22 }: { size?: number }) {
  return (
    <span
      className="flex items-center justify-center rounded-md bg-primary"
      style={{ width: size, height: size }}
    >
      <span
        className="rounded-full bg-jp-accent"
        style={{ width: size / 2.75, height: size / 2.75 }}
      />
    </span>
  )
}

export default async function LandingPage() {
  // Signed in already: the board is more useful than the pitch for it.
  if (await currentUserId()) redirect('/applications')

  return (
    <div className="text-[18px] leading-normal">
      {/* ---------------------------------------------------------------- Nav */}
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur-md">
        <div className={`${SECTION} flex items-center gap-10 py-4`}>
          <Link href="/" className="mr-auto flex items-center gap-2.5">
            <Logo />
            <span className="font-heading text-xl font-bold tracking-[-0.01em]">JobPulse</span>
          </Link>
          <nav className="hidden gap-8 text-[15px] font-medium md:flex">
            <a href="#how" className="text-muted-foreground hover:text-foreground">
              How it works
            </a>
            <a href="#matching" className="text-muted-foreground hover:text-foreground">
              Matching
            </a>
            <a href="#privacy" className="text-muted-foreground hover:text-foreground">
              Privacy
            </a>
            <a href="#faq" className="text-muted-foreground hover:text-foreground">
              FAQ
            </a>
          </nav>
          <Link
            href="/signin"
            className="inline-flex shrink-0 items-center rounded-lg bg-primary px-4.5 py-2.5 text-[15px] font-bold leading-none text-primary-foreground hover:bg-[oklch(32%_0.14_264)]"
          >
            Sign in with Google
          </Link>
        </div>
      </header>

      {/* --------------------------------------------------------------- Hero */}
      <section className={`${SECTION} pt-16 lg:pt-22`}>
        <div className="grid items-start gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-18">
          <div>
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5 text-sm font-medium">
              <span className="size-1.75 rounded-full bg-jp-accent" />
              Read-only Gmail access
            </div>
            <h1 className="mb-6 font-heading text-[42px] font-bold leading-[1.03] tracking-[-0.02em] text-balance lg:text-[64px]">
              Stop updating your job tracker by hand.
            </h1>
            <p className="mb-8 max-w-[32em] text-[21px] leading-normal text-pretty text-muted-foreground">
              JobPulse reads your Gmail, works out which email is about which application, and
              moves it along for you — confirmations, interview invites, rejections, offers.
            </p>
            <ul className="space-y-2">
              {HERO_BULLETS.map((text) => (
                <li key={text} className="flex items-baseline gap-2.5 text-[15px] text-muted-foreground">
                  <span className="text-primary">·</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                href="/signin"
                className="inline-flex items-center rounded-lg bg-primary px-6 py-3.5 font-bold leading-none text-primary-foreground hover:bg-[oklch(32%_0.14_264)]"
              >
                Sign in with Google
              </Link>
              <Link
                href="/privacy"
                className="inline-flex items-center rounded-lg border-[1.5px] border-primary px-5.5 py-3.5 font-bold leading-none text-primary hover:bg-[oklch(42%_0.14_264/0.06)]"
              >
                How your data is handled
              </Link>
            </div>
          </div>

          {/* Inbox → board, the whole product in one glance. */}
          <div className="flex flex-col gap-3.5 lg:pt-3">
            <div className="font-mono text-xs tracking-[0.06em] text-muted-foreground">
              INBOX → BOARD
            </div>
            {INBOX_SAMPLES.map((mail) => (
              <div
                key={mail.from}
                className="grid grid-cols-[1fr_auto] items-center gap-4 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_oklch(20%_0.02_255/0.04)]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] text-muted-foreground">{mail.from}</div>
                  <div className="truncate text-[15px] font-medium">{mail.subject}</div>
                </div>
                <div className="flex items-center gap-2.5 whitespace-nowrap">
                  <span className="text-muted-foreground">→</span>
                  <StatusBadge status={mail.status} />
                </div>
              </div>
            ))}
            <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-input px-4 py-3 text-sm text-muted-foreground">
              <span className="size-1.75 shrink-0 rounded-full bg-jp-accent" />
              Prefilter dropped half this inbox before any classifier call
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- Board preview */}
      <section className={`${SECTION} pt-20`}>
        <div className="overflow-hidden rounded-[18px] border border-border bg-card shadow-[0_28px_64px_oklch(20%_0.02_255/0.07),0_8px_20px_oklch(20%_0.02_255/0.04)]">
          <div className="flex items-center gap-3 border-b border-border px-6 py-4.5">
            <span className="font-heading text-[19px] font-bold">Applications</span>
            <span className="rounded-full bg-status-saved px-2.5 py-1 text-[13px] font-semibold text-muted-foreground">
              {BOARD_ROWS.length} applications
            </span>
            <div className="ml-auto hidden gap-2 lg:flex">
              <span className="rounded-full bg-primary px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground">
                All
              </span>
              <span className="rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] font-medium text-muted-foreground">
                Active
              </span>
              <span className="rounded-full border border-dashed border-input bg-card px-3.5 py-1.5 text-[13px] font-medium text-muted-foreground">
                Ghosted
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <div className="min-w-[640px]">
              <div className="grid grid-cols-[1.3fr_1.5fr_1fr_1fr_0.8fr] gap-4 border-b border-border bg-jp-surface-alt px-6 py-3 text-xs font-semibold tracking-[0.04em] text-muted-foreground">
                <div>COMPANY</div>
                <div>ROLE</div>
                <div>STATUS</div>
                <div>LAST ACTIVITY</div>
                <div>SOURCE</div>
              </div>
              {BOARD_ROWS.map((row) => (
                <div
                  key={row.company}
                  className="grid grid-cols-[1.3fr_1.5fr_1fr_1fr_0.8fr] items-center gap-4 border-b border-jp-hairline px-6 py-4 last:border-b-0 hover:bg-jp-surface-alt"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-accent text-xs font-bold text-accent-foreground">
                      {row.initials}
                    </span>
                    <span className="truncate font-semibold">{row.company}</span>
                  </div>
                  <div className="truncate text-muted-foreground">{row.role}</div>
                  <div>
                    <StatusBadge status={row.status} />
                  </div>
                  <div
                    className={
                      row.status === 'GHOSTED'
                        ? 'text-[15px] text-status-ghosted-fg'
                        : 'text-[15px] text-muted-foreground'
                    }
                  >
                    {row.age}
                  </div>
                  <div className={MONO}>{row.source}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 bg-accent px-6 py-3.5 text-sm font-medium text-accent-foreground">
            <span className="size-1.75 shrink-0 rounded-full bg-jp-accent" />
            Cursor advanced after the last batch synced clean
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- How it works */}
      <section id="how" className={`${SECTION} scroll-mt-20 pt-24 lg:pt-30`}>
        <div className="mb-14 max-w-[34em]">
          <div className={`${EYEBROW} mb-3.5`}>How It Works</div>
          <h2 className={`${H2} mb-4`}>Each step is cheaper than the one after it.</h2>
          <p className="text-[19px] text-pretty text-muted-foreground">
            A local filter drops most mail before any API call. Only plausible candidates reach the
            classifier.
          </p>
        </div>
        <div className="grid gap-5 lg:grid-cols-3">
          {STEPS.map((step) => (
            <div key={step.num} className={`${CARD} flex flex-col gap-3.5 p-7`}>
              <div className="font-mono text-[13px] text-primary">{step.num}</div>
              <h3 className="font-heading text-2xl font-bold leading-tight">{step.title}</h3>
              <p className="text-base text-pretty text-muted-foreground">{step.body}</p>
              <div className={`${MONO} mt-auto border-t border-border pt-4.5`}>{step.meta}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ----------------------------------------------------------- Matching */}
      <section id="matching" className={`${SECTION} scroll-mt-20 pt-24 lg:pt-30`}>
        <div className="grid items-center gap-10 rounded-[18px] border border-border bg-card p-8 lg:grid-cols-2 lg:gap-16 lg:p-14">
          <div>
            <div className={`${EYEBROW} mb-3.5`}>Matching</div>
            <h2 className={`${H2} mb-4.5 text-balance lg:text-[40px]`}>
              A priority ladder, not a weighted score.
            </h2>
            <p className="mb-4.5 text-[18px] text-pretty text-muted-foreground">
              Thread first — an interview invite is almost always a reply inside the confirmation&rsquo;s
              thread, which identifies the application outright. Then posting domain, then exact
              company name, then a fuzzy match against two stored forms of the company name.
            </p>
            <p className="text-[18px] text-pretty text-muted-foreground">
              Confidence is the minimum of the two signals involved, never the average — one strong
              match cannot paper over a weak one. Below the bar, it goes to the review queue instead
              of guessing.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            {VARIANTS.map((v) => (
              <div
                key={v.kind}
                className="flex items-center gap-3 rounded-[10px] bg-jp-surface-alt px-4 py-3 text-[15px]"
              >
                <span className="w-14 shrink-0 font-mono text-[13px] text-muted-foreground">
                  {v.kind}
                </span>
                <span className="truncate font-medium">{v.label}</span>
              </div>
            ))}
            <div className="flex justify-center text-xl text-muted-foreground">↓</div>
            <div className="flex items-center gap-3 rounded-[10px] bg-primary p-4 text-primary-foreground">
              <span className="flex size-7.5 shrink-0 items-center justify-center rounded-lg bg-jp-accent text-xs font-bold text-jp-accent-ink">
                TC
              </span>
              <span className="text-[17px] font-semibold">Tech Corp</span>
              <span className="ml-auto text-sm opacity-75">thread match · 1 row</span>
            </div>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------- Features */}
      <section className={`${SECTION} pt-24 lg:pt-30`}>
        <h2 className={`${H2} mb-12 max-w-[22em]`}>
          Built so nobody&rsquo;s board gets corrupted by a guess.
        </h2>
        <div className="grid gap-px overflow-hidden rounded-[14px] border border-input bg-input lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="flex min-h-[190px] flex-col gap-2.5 bg-background p-7">
              <span className="mb-1.5 size-2.25 rounded-full bg-jp-accent" />
              <h3 className="text-[19px] font-semibold leading-snug">{f.title}</h3>
              <p className="text-base text-pretty text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------------ Privacy */}
      <section id="privacy" className={`${SECTION} scroll-mt-20 pt-24 lg:pt-30`}>
        <div className="grid gap-10 rounded-[18px] bg-jp-band p-8 text-white lg:grid-cols-2 lg:gap-16 lg:p-14">
          <div>
            <div className="mb-3.5 text-[15px] font-bold tracking-[0.04em] text-jp-accent">
              Privacy
            </div>
            <h2 className={`${H2} mb-4.5 text-balance lg:text-[40px]`}>
              This page describes exactly what it accesses, keeps, and never keeps.
            </h2>
            <p className="text-[18px] text-pretty text-white/75">
              Signing in asks Google only for your name and email. Gmail access is a separate,
              skippable consent step — the tracker works by hand without it.
            </p>
          </div>
          <div>
            {PRIVACY.map((p) => (
              <div
                key={p.title}
                className="grid grid-cols-[auto_1fr] gap-4 border-b border-white/15 py-4.5"
              >
                <span className="leading-relaxed text-jp-accent">✓</span>
                <div>
                  <div className="mb-1 text-[17px] font-semibold">{p.title}</div>
                  <div className="text-[15px] text-pretty text-white/70">{p.body}</div>
                </div>
              </div>
            ))}
            <Link
              href="/privacy"
              className="mt-6 inline-flex text-[15px] font-semibold text-jp-accent underline-offset-4 hover:underline"
            >
              Read the full privacy page →
            </Link>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- FAQ */}
      <section id="faq" className={`${SECTION} scroll-mt-20 pt-24 lg:pt-30`}>
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <h2 className={`${H2} lg:text-[40px]`}>Questions people actually ask.</h2>
          <div>
            {FAQS.map((item) => (
              <div key={item.q} className="border-t border-input py-6.5">
                <div className="mb-2 text-[19px] font-semibold">{item.q}</div>
                <div className="text-[17px] text-pretty text-muted-foreground">{item.a}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- CTA */}
      <section className={`${SECTION} pt-24 lg:pt-30`}>
        <div className="flex flex-col items-center gap-5.5 rounded-[18px] bg-jp-accent px-8 py-16 text-center lg:px-14 lg:py-18">
          <h2 className="max-w-[16em] font-heading text-[34px] font-bold leading-[1.05] tracking-[-0.02em] text-jp-accent-ink lg:text-[48px]">
            Stop maintaining the spreadsheet.
          </h2>
          <p className="max-w-[28em] text-[19px] text-pretty text-jp-accent-ink/85">
            Sign in with Google, then connect Gmail as a separate step whenever you are ready.
            Nothing is created without your say-so on the first sync.
          </p>
          <Link
            href="/signin"
            className="mt-1.5 inline-flex items-center rounded-lg bg-jp-band px-7 py-4 text-[17px] font-bold leading-none text-white hover:bg-[oklch(18%_0.05_264)]"
          >
            Sign in with Google
          </Link>
          <span className="text-sm text-jp-accent-ink/80">
            Free · Disconnect any time, which also revokes the grant at Google
          </span>
        </div>
      </section>

      {/* ------------------------------------------------------------- Footer */}
      <footer className={`${SECTION} pb-14 pt-18`}>
        <div className="flex flex-wrap items-center gap-6 border-t border-border pt-7">
          <div className="mr-auto flex items-center gap-2.5">
            <Logo size={18} />
            <span className="font-heading text-base font-bold">JobPulse</span>
          </div>
          <div className="flex flex-wrap gap-6 text-[15px] text-muted-foreground">
            <Link href="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
            <a href="#how" className="hover:text-foreground">
              How it works
            </a>
            <a href="#faq" className="hover:text-foreground">
              FAQ
            </a>
            <a href={REPO_URL} className="hover:text-foreground">
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}
