import 'dotenv/config'

import { PrismaPg } from '@prisma/adapter-pg'

import { PrismaClient } from '../generated/prisma/client'
import type { ApplicationStatus, LocationType } from '../generated/prisma/enums'
import { normalizeCompany, normalizeCompanyCompact, normalizeTitle } from '../lib/normalize'

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
})

const SEED_EMAIL = 'seed@jobpulse.local'
const DAY = 86_400_000

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY)
}

/**
 * Seed data is chosen to exercise the matcher and the ghosted calculation, not
 * merely to fill the screen. Specifics that matter:
 *
 *   - Legal suffixes ("TechCorp, Inc.") verify normalisation collapses variants.
 *   - Two roles at one company force the job-title tiebreak to matter.
 *   - "Northwind Systems" / "Northwind Solutions" are deliberately close, so a
 *     too-loose trigram threshold shows up as a wrong match rather than staying
 *     invisible.
 *   - One APPLIED row is 47 days stale, which must render as Ghosted.
 *   - Two rows carry gmailThreadId, so thread matching is testable before Gmail
 *     is ever connected.
 */
type Seed = {
  company: string
  title: string
  url?: string
  status: ApplicationStatus
  appliedDaysAgo?: number
  lastActivityDaysAgo: number
  locationType?: LocationType
  salaryMin?: number
  salaryMax?: number
  notes?: string
  cvVersion?: string
  threadId?: string
}

const SEEDS: Seed[] = [
  {
    company: 'TechCorp, Inc.',
    title: 'Senior Frontend Engineer',
    url: 'https://techcorp.com/careers/senior-frontend-engineer',
    status: 'INTERVIEWING',
    appliedDaysAgo: 21,
    lastActivityDaysAgo: 3,
    locationType: 'REMOTE',
    salaryMin: 120000,
    salaryMax: 150000,
    cvVersion: 'frontend-v3',
    notes: 'Recruiter mentioned a take-home in round two.',
    threadId: 'thread-techcorp-senior',
  },
  {
    // Same company, different role — the title tiebreak has to separate these.
    company: 'TechCorp',
    title: 'Staff Engineer, Platform',
    url: 'https://techcorp.com/careers/staff-platform',
    status: 'APPLIED',
    appliedDaysAgo: 9,
    lastActivityDaysAgo: 9,
    locationType: 'HYBRID',
    cvVersion: 'platform-v1',
  },
  {
    company: 'Globex Corporation',
    title: 'Frontend Engineer',
    url: 'https://boards.greenhouse.io/globex/jobs/4412',
    status: 'OFFER',
    appliedDaysAgo: 34,
    lastActivityDaysAgo: 2,
    locationType: 'REMOTE',
    salaryMin: 135000,
    salaryMax: 135000,
    notes: 'Offer received. Needs a decision by end of month.',
    cvVersion: 'frontend-v3',
    threadId: 'thread-globex-offer',
  },
  {
    // 47 days of silence on an APPLIED row → must display as Ghosted.
    company: 'Initech LLC',
    title: 'React Developer',
    url: 'https://initech.example.com/jobs/react',
    status: 'APPLIED',
    appliedDaysAgo: 47,
    lastActivityDaysAgo: 47,
    locationType: 'ONSITE',
    cvVersion: 'frontend-v2',
  },
  {
    // 29 days — one day short of the threshold, so it must NOT be ghosted.
    company: 'Umbrella Health',
    title: 'Software Engineer II',
    status: 'APPLIED',
    appliedDaysAgo: 29,
    lastActivityDaysAgo: 29,
    locationType: 'HYBRID',
  },
  {
    company: 'Northwind Systems',
    title: 'Frontend Engineer',
    url: 'https://jobs.lever.co/northwind-systems/fe-eng',
    status: 'APPLIED',
    appliedDaysAgo: 12,
    lastActivityDaysAgo: 12,
    locationType: 'REMOTE',
  },
  {
    // Deliberately similar to the row above. A too-loose fuzzy threshold will
    // mis-route mail between these two, which is the point of having both.
    company: 'Northwind Solutions',
    title: 'Full Stack Developer',
    status: 'SAVED',
    lastActivityDaysAgo: 1,
    locationType: 'REMOTE',
  },
  {
    company: 'Stark Industries',
    title: 'Senior React Engineer',
    url: 'https://stark.example.com/careers/react',
    status: 'REJECTED',
    appliedDaysAgo: 40,
    lastActivityDaysAgo: 18,
    locationType: 'ONSITE',
    notes: 'Rejected after the system design round.',
    cvVersion: 'frontend-v2',
  },
  {
    company: 'Wayne Enterprises Ltd.',
    title: 'Frontend Platform Engineer',
    status: 'REJECTED',
    appliedDaysAgo: 55,
    lastActivityDaysAgo: 30,
    locationType: 'HYBRID',
  },
  {
    company: 'Acme GmbH',
    title: 'TypeScript Engineer',
    url: 'https://acme-jobs.ashbyhq.com/acme/ts-engineer',
    status: 'INTERVIEWING',
    appliedDaysAgo: 16,
    lastActivityDaysAgo: 5,
    locationType: 'REMOTE',
    salaryMin: 90000,
    salaryMax: 110000,
    cvVersion: 'frontend-v3',
  },
  {
    company: 'Soylent Pvt Ltd',
    title: 'UI Engineer',
    status: 'APPLIED',
    appliedDaysAgo: 6,
    lastActivityDaysAgo: 6,
    locationType: 'ONSITE',
  },
  {
    company: 'Hooli',
    title: 'Frontend Engineer, Growth',
    url: 'https://hooli.example.com/jobs/growth-fe',
    status: 'APPLIED',
    appliedDaysAgo: 33,
    lastActivityDaysAgo: 33,
    locationType: 'REMOTE',
  },
  {
    company: "O'Reilly Media",
    title: 'Senior Web Developer',
    status: 'SAVED',
    lastActivityDaysAgo: 4,
    locationType: 'REMOTE',
    notes: 'Posting closes in two weeks.',
  },
  {
    company: 'Björn Software AB',
    title: 'Frontend Developer',
    status: 'SAVED',
    lastActivityDaysAgo: 8,
    locationType: 'HYBRID',
  },
  {
    company: 'Cyberdyne Systems',
    title: 'Engineer, Design Systems',
    url: 'https://cyberdyne.example.com/careers/design-systems',
    status: 'INTERVIEWING',
    appliedDaysAgo: 25,
    lastActivityDaysAgo: 7,
    locationType: 'REMOTE',
    salaryMin: 115000,
    salaryMax: 140000,
    cvVersion: 'frontend-v3',
  },
  {
    company: 'Vandelay Industries',
    title: 'Frontend Engineer',
    status: 'APPLIED',
    appliedDaysAgo: 61,
    lastActivityDaysAgo: 61,
    locationType: 'ONSITE',
    notes: 'Applied via LinkedIn Easy Apply. No confirmation email.',
  },
]

async function main() {
  const user = await db.user.upsert({
    where: { email: SEED_EMAIL },
    update: {},
    create: { email: SEED_EMAIL, name: 'Seed User' },
  })

  // Idempotent: wipe this user's applications so re-seeding doesn't accumulate.
  // Timeline events cascade from the application delete.
  await db.reviewItem.deleteMany({ where: { userId: user.id } })
  await db.processedMessage.deleteMany({ where: { userId: user.id } })
  await db.application.deleteMany({ where: { userId: user.id } })

  for (const seed of SEEDS) {
    const lastActivityAt = daysAgo(seed.lastActivityDaysAgo)
    const appliedAt = seed.appliedDaysAgo === undefined ? null : daysAgo(seed.appliedDaysAgo)

    const application = await db.application.create({
      data: {
        userId: user.id,
        company: seed.company,
        companyNormalized: normalizeCompany(seed.company),
        companyCompact: normalizeCompanyCompact(seed.company),
        title: seed.title,
        titleNormalized: normalizeTitle(seed.title),
        url: seed.url ?? null,
        status: seed.status,
        // Rows carrying a threadId represent a status the pipeline set from an
        // email, so their statusSource must say EMAIL. Keeping it MANUAL here
        // would contradict their own timeline and, worse, would leave no seeded
        // row exercising the MANUAL-vs-EMAIL confidence gate in
        // lib/transitions.ts.
        statusSource: seed.threadId ? 'EMAIL' : 'MANUAL',
        statusSetAt: lastActivityAt,
        appliedAt,
        locationType: seed.locationType ?? null,
        salaryMin: seed.salaryMin ?? null,
        salaryMax: seed.salaryMax ?? null,
        salaryCurrency: seed.salaryMin ? 'USD' : null,
        notes: seed.notes ?? null,
        cvVersion: seed.cvVersion ?? null,
        lastActivityAt,
        createdAt: appliedAt ?? lastActivityAt,
      },
    })

    const events = [
      {
        applicationId: application.id,
        type: 'CREATED' as const,
        description: `Added ${seed.company} — ${seed.title}`,
        source: 'MANUAL' as const,
        occurredAt: appliedAt ?? lastActivityAt,
      },
    ]

    // Anything past SAVED implies an applied transition happened.
    if (seed.status !== 'SAVED' && appliedAt) {
      events.push({
        applicationId: application.id,
        type: 'STATUS_CHANGE' as const,
        description: 'Marked as applied',
        source: 'MANUAL' as const,
        occurredAt: appliedAt,
        fromStatus: 'SAVED',
        toStatus: 'APPLIED',
      } as never)
    }

    // The current status, if it moved beyond APPLIED. Two of these carry a
    // gmailThreadId so thread matching is exercisable without a live inbox.
    if (['INTERVIEWING', 'OFFER', 'REJECTED'].includes(seed.status)) {
      events.push({
        applicationId: application.id,
        type: 'STATUS_CHANGE' as const,
        description: `Status changed to ${seed.status.toLowerCase()}`,
        source: seed.threadId ? ('EMAIL' as const) : ('MANUAL' as const),
        occurredAt: lastActivityAt,
        fromStatus: 'APPLIED',
        toStatus: seed.status,
        gmailThreadId: seed.threadId ?? null,
        gmailMessageId: seed.threadId ? `${seed.threadId}-msg-1` : null,
      } as never)
    }

    await db.timelineEvent.createMany({ data: events })
  }

  // -------------------------------------------------------------------------
  // Sample review items, so the review queue is developable without Gmail.
  //
  // Chosen to cover the three shapes the UI has to handle: a confident
  // suggestion, the rejection-over-offer escalation (which is deliberately
  // unactionable by automation at any confidence), and an email that matches
  // nothing.
  // -------------------------------------------------------------------------
  const globex = await db.application.findFirst({
    where: { userId: user.id, company: 'Globex Corporation' },
    select: { id: true },
  })
  const northwind = await db.application.findFirst({
    where: { userId: user.id, company: 'Northwind Systems' },
    select: { id: true },
  })

  const reviewItems = [
    {
      gmailMessageId: 'seed-review-1',
      gmailThreadId: 'seed-thread-1',
      fromAddress: 'Northwind Systems via Lever <no-reply@hire.lever.co>',
      fromName: 'Northwind Systems',
      subject: 'Interview invitation — Northwind Systems',
      snippet: 'We would like to invite you to a first-round interview for the Frontend Engineer role.',
      receivedAt: daysAgo(1),
      category: 'INTERVIEW_INVITE' as const,
      confidence: 0.9,
      suggestedApplicationId: northwind?.id ?? null,
      proposedStatus: 'INTERVIEWING' as const,
      matchReason:
        'Company matches your Northwind Systems application. Suggests interviewing, but confidence 0.90 is below 0.92',
      extracted: { category: 'INTERVIEW_INVITE', company: 'Northwind Systems', jobTitle: 'Frontend Engineer', confidence: 0.9 },
    },
    {
      // The escalation case: never applied automatically, at any confidence.
      gmailMessageId: 'seed-review-2',
      gmailThreadId: 'seed-thread-2',
      fromAddress: 'Globex Recruiting <careers@globex.com>',
      fromName: 'Globex Recruiting',
      subject: 'Update on your Globex application',
      snippet:
        'Unfortunately we have decided to move forward with other candidates for this position.',
      receivedAt: daysAgo(0),
      category: 'REJECTION' as const,
      confidence: 0.94,
      suggestedApplicationId: globex?.id ?? null,
      proposedStatus: 'REJECTED' as const,
      matchReason:
        'Company matches your Globex Corporation application. A rejection arrived for an application you have an offer on — confirm before changing it',
      extracted: { category: 'REJECTION', company: 'Globex', jobTitle: null, confidence: 0.94 },
    },
    {
      gmailMessageId: 'seed-review-3',
      gmailThreadId: 'seed-thread-3',
      fromAddress: 'Initrode Talent <talent@initrode.example.com>',
      fromName: 'Initrode Talent',
      subject: 'Thank you for applying to Initrode',
      snippet: 'We have received your application for the Senior Engineer role and will be in touch.',
      receivedAt: daysAgo(2),
      category: 'CONFIRMATION' as const,
      confidence: 0.88,
      suggestedApplicationId: null,
      proposedStatus: null,
      matchReason: 'No application matches "Initrode"',
      extracted: { category: 'CONFIRMATION', company: 'Initrode', jobTitle: 'Senior Engineer', confidence: 0.88 },
    },
  ]

  for (const item of reviewItems) {
    await db.reviewItem.create({ data: { userId: user.id, state: 'PENDING', ...item } })
  }

  const counts = await db.application.groupBy({
    by: ['status'],
    where: { userId: user.id },
    _count: true,
  })

  console.log(`Seeded user ${user.email} (${user.id})`)
  console.log(`Applications: ${SEEDS.length}`)
  for (const row of counts) console.log(`  ${row.status.padEnd(13)} ${row._count}`)
  console.log(`Timeline events: ${await db.timelineEvent.count()}`)
  console.log(`Pending review items: ${await db.reviewItem.count({ where: { userId: user.id, state: 'PENDING' } })}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
