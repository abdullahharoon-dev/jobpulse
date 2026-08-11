import 'dotenv/config'

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApplicationStatus, EmailCategory } from '@/generated/prisma/enums'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: () => {
    throw new Error('REDIRECT')
  },
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

// Stub the session module: it chooses the acting user and severs the import chain
// into next-auth, which cannot resolve outside the Next runtime.
const { sessionState } = vi.hoisted(() => ({ sessionState: { userId: '' } }))
vi.mock('@/lib/session', () => ({
  requireUserIdOrThrow: async () => {
    if (!sessionState.userId) throw new Error('UNAUTHENTICATED')
    return sessionState.userId
  },
  requireUserId: async () => sessionState.userId,
  currentUserId: async () => sessionState.userId || null,
  isDevBypassActive: () => false,
}))

const { confirmReviewItem, createFromReviewItem, dismissReviewItem, dismissAllPending } =
  await import('@/app/(app)/review/actions')
const { db } = await import('@/lib/db')
const { normalizeCompany, normalizeCompanyCompact, normalizeTitle } = await import(
  '@/lib/normalize'
)

/**
 * Review-queue integration tests, against the real local Postgres.
 *
 * The behaviour that matters here is the difference between what automation may
 * do and what a person may do — in particular that confirming DOES override the
 * rejection-over-offer escalation, and DOES NOT override the rank rule.
 */

let userId: string
const cleanup: string[] = []

async function makeUser() {
  const user = await db.user.create({
    data: { email: `review-test-${Date.now()}-${Math.random()}@jobpulse.local` },
  })
  cleanup.push(user.id)
  sessionState.userId = user.id
  return user.id
}

async function makeApplication(
  company: string,
  title: string,
  status: ApplicationStatus,
  statusSource: 'MANUAL' | 'EMAIL' = 'MANUAL',
) {
  return db.application.create({
    data: {
      userId,
      company,
      companyNormalized: normalizeCompany(company),
      companyCompact: normalizeCompanyCompact(company),
      title,
      titleNormalized: normalizeTitle(title),
      status,
      statusSource,
    },
  })
}

async function makeReviewItem(options: {
  category: EmailCategory
  confidence: number
  suggestedApplicationId?: string | null
  proposedStatus?: ApplicationStatus | null
  subject?: string
}) {
  return db.reviewItem.create({
    data: {
      userId,
      gmailMessageId: `msg-${Math.random().toString(36).slice(2)}`,
      gmailThreadId: `thread-${Math.random().toString(36).slice(2)}`,
      fromAddress: 'Careers <careers@example.com>',
      fromName: 'Careers',
      subject: options.subject ?? 'An email',
      snippet: 'A short preview of the email.',
      receivedAt: new Date(),
      extracted: { category: options.category, company: 'Example', jobTitle: null, confidence: options.confidence },
      category: options.category,
      confidence: options.confidence,
      suggestedApplicationId: options.suggestedApplicationId ?? null,
      proposedStatus: options.proposedStatus ?? null,
      state: 'PENDING',
    },
  })
}

beforeEach(async () => {
  userId = await makeUser()
})

afterAll(async () => {
  for (const id of cleanup) {
    await db.user.delete({ where: { id } }).catch(() => {})
  }
  await db.$disconnect()
})

describe('confirming applies through the shared write path', () => {
  it('moves the status and records an EMAIL-sourced timeline event', async () => {
    const application = await makeApplication('Example', 'Engineer', 'APPLIED')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      confidence: 0.5,
      suggestedApplicationId: application.id,
      proposedStatus: 'INTERVIEWING',
    })

    const result = await confirmReviewItem(item.id)
    expect(result.ok).toBe(true)

    const updated = await db.application.findUniqueOrThrow({
      where: { id: application.id },
      include: { timelineEvents: { orderBy: { occurredAt: 'desc' } } },
    })

    expect(updated.status).toBe('INTERVIEWING')
    // A person decided, so future automatic changes face the higher bar…
    expect(updated.statusSource).toBe('MANUAL')
    // …but the evidence was an email, and the timeline says so.
    expect(updated.timelineEvents[0]!.source).toBe('EMAIL')
    expect(updated.timelineEvents[0]!.type).toBe('STATUS_CHANGE')
  })

  it('records the thread id, so the next email in the conversation matches instantly', async () => {
    const application = await makeApplication('Example', 'Engineer', 'APPLIED')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      confidence: 0.5,
      suggestedApplicationId: application.id,
    })

    await confirmReviewItem(item.id)

    const event = await db.timelineEvent.findFirstOrThrow({
      where: { applicationId: application.id, type: 'STATUS_CHANGE' },
    })
    expect(event.gmailThreadId).toBe(item.gmailThreadId)
    expect(event.gmailMessageId).toBe(item.gmailMessageId)
  })

  it('applies at a confidence automation would have refused', async () => {
    const application = await makeApplication('Example', 'Engineer', 'APPLIED', 'MANUAL')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      // Far below both the 0.85 and 0.92 thresholds.
      confidence: 0.05,
      suggestedApplicationId: application.id,
    })

    await confirmReviewItem(item.id)
    expect((await db.application.findUniqueOrThrow({ where: { id: application.id } })).status).toBe(
      'INTERVIEWING',
    )
  })

  it('marks the item CONFIRMED and stops it reappearing', async () => {
    const application = await makeApplication('Example', 'Engineer', 'APPLIED')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      confidence: 0.5,
      suggestedApplicationId: application.id,
    })

    await confirmReviewItem(item.id)

    const resolved = await db.reviewItem.findUniqueOrThrow({ where: { id: item.id } })
    expect(resolved.state).toBe('CONFIRMED')
    expect(resolved.resolvedAt).not.toBeNull()

    // A second confirm is rejected rather than applied twice.
    expect((await confirmReviewItem(item.id)).ok).toBe(false)
  })
})

describe('what confirmation overrides, and what it does not', () => {
  it('DOES override the rejection-over-offer escalation', async () => {
    // Automation must never do this at any confidence. A person explicitly
    // confirming is a different question, and the answer is yes.
    const application = await makeApplication('Example', 'Engineer', 'OFFER')
    const item = await makeReviewItem({
      category: 'REJECTION',
      confidence: 0.94,
      suggestedApplicationId: application.id,
      proposedStatus: 'REJECTED',
    })

    const result = await confirmReviewItem(item.id)
    expect(result.ok).toBe(true)
    expect((await db.application.findUniqueOrThrow({ where: { id: application.id } })).status).toBe(
      'REJECTED',
    )
  })

  it('DOES let a person reopen a rejected application', async () => {
    const application = await makeApplication('Example', 'Engineer', 'REJECTED')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      confidence: 0.6,
      suggestedApplicationId: application.id,
    })

    await confirmReviewItem(item.id)
    expect((await db.application.findUniqueOrThrow({ where: { id: application.id } })).status).toBe(
      'INTERVIEWING',
    )
  })

  it('does NOT override the rank rule — confirmation is not permission to corrupt data', async () => {
    // A confirmed confirmation email must not drag INTERVIEWING back to APPLIED.
    const application = await makeApplication('Example', 'Engineer', 'INTERVIEWING')
    const item = await makeReviewItem({
      category: 'CONFIRMATION',
      confidence: 1,
      suggestedApplicationId: application.id,
    })

    const result = await confirmReviewItem(item.id)
    expect(result.ok).toBe(true)

    const updated = await db.application.findUniqueOrThrow({
      where: { id: application.id },
      include: { timelineEvents: true },
    })

    // Status untouched, but the email is still linked and logged — so the user
    // can see it was read, and the thread is now known.
    expect(updated.status).toBe('INTERVIEWING')
    expect(updated.timelineEvents.some((event) => event.type === 'EMAIL_MATCHED')).toBe(true)
  })
})

describe('correcting a wrong suggestion', () => {
  it('links to a different application when the matcher guessed wrong', async () => {
    const wrong = await makeApplication('Wrong Co', 'Engineer', 'APPLIED')
    const right = await makeApplication('Right Co', 'Developer', 'APPLIED')
    const item = await makeReviewItem({
      category: 'INTERVIEW_INVITE',
      confidence: 0.6,
      suggestedApplicationId: wrong.id,
    })

    await confirmReviewItem(item.id, right.id)

    expect((await db.application.findUniqueOrThrow({ where: { id: right.id } })).status).toBe(
      'INTERVIEWING',
    )
    expect((await db.application.findUniqueOrThrow({ where: { id: wrong.id } })).status).toBe(
      'APPLIED',
    )
  })

  it('refuses when there is no suggestion and none was chosen', async () => {
    const item = await makeReviewItem({ category: 'CONFIRMATION', confidence: 0.8 })
    const result = await confirmReviewItem(item.id)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/pick an application|create a new one/i)
  })

  it('will not link to another user’s application', async () => {
    const item = await makeReviewItem({ category: 'INTERVIEW_INVITE', confidence: 0.9 })

    const otherUserId = userId
    const intruderId = await makeUser()
    const foreign = await db.application.create({
      data: {
        userId: intruderId,
        company: 'Foreign',
        companyNormalized: 'foreign',
        companyCompact: 'foreign',
        title: 'Dev',
        titleNormalized: 'dev',
        status: 'APPLIED',
      },
    })

    // Act as the original user again, targeting the intruder's application.
    sessionState.userId = otherUserId
    const result = await confirmReviewItem(item.id, foreign.id)
    expect(result.ok).toBe(false)
    expect((await db.application.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe(
      'APPLIED',
    )
  })
})

describe('creating from a review item', () => {
  it('creates an application at the status the category implies', async () => {
    const item = await makeReviewItem({ category: 'REJECTION', confidence: 0.9 })

    const result = await createFromReviewItem(item.id, { company: 'New Co, Inc.', title: 'Engineer' })
    expect(result.ok).toBe(true)

    const created = await db.application.findFirstOrThrow({
      where: { userId, company: 'New Co, Inc.' },
      include: { timelineEvents: true },
    })

    // A rejection you never tracked is still worth recording as rejected.
    expect(created.status).toBe('REJECTED')
    // Normalised on write, both forms, like every other creation path.
    // Note 'Co' AND 'Inc' are both legal suffixes, so the stripped form is
    // just 'new' — which is exactly why the compact form exists alongside it.
    expect(created.companyNormalized).toBe('new')
    expect(created.companyCompact).toBe('newcoinc')
    expect(created.timelineEvents[0]!.type).toBe('CREATED')
    expect(created.timelineEvents[0]!.source).toBe('EMAIL')
  })

  it('defaults the title rather than failing when none was extracted', async () => {
    const item = await makeReviewItem({ category: 'CONFIRMATION', confidence: 0.9 })
    await createFromReviewItem(item.id, { company: 'Titleless Co' })

    const created = await db.application.findFirstOrThrow({
      where: { userId, company: 'Titleless Co' },
    })
    expect(created.title).toBe('Unknown role')
    expect(created.status).toBe('APPLIED')
  })

  it('rejects a blank company', async () => {
    const item = await makeReviewItem({ category: 'CONFIRMATION', confidence: 0.9 })
    const result = await createFromReviewItem(item.id, { company: '   ' })
    expect(result.ok).toBe(false)
  })
})

describe('dismissing', () => {
  it('keeps the row as DISMISSED rather than deleting the decision', async () => {
    const item = await makeReviewItem({ category: 'CONFIRMATION', confidence: 0.5 })
    expect((await dismissReviewItem(item.id)).ok).toBe(true)

    const resolved = await db.reviewItem.findUniqueOrThrow({ where: { id: item.id } })
    expect(resolved.state).toBe('DISMISSED')
    expect(resolved.resolvedAt).not.toBeNull()
  })

  it('changes no application when dismissing', async () => {
    const application = await makeApplication('Example', 'Engineer', 'APPLIED')
    const item = await makeReviewItem({
      category: 'REJECTION',
      confidence: 0.99,
      suggestedApplicationId: application.id,
    })

    await dismissReviewItem(item.id)
    expect((await db.application.findUniqueOrThrow({ where: { id: application.id } })).status).toBe(
      'APPLIED',
    )
  })

  it('bulk-dismisses only the acting user’s pending items', async () => {
    await makeReviewItem({ category: 'CONFIRMATION', confidence: 0.5 })
    await makeReviewItem({ category: 'REJECTION', confidence: 0.5 })

    const mine = userId
    const otherId = await makeUser()
    // Created explicitly under the other user — makeReviewItem() reads the
    // module-level userId, which makeUser() deliberately leaves alone.
    await db.reviewItem.create({
      data: {
        userId: otherId,
        gmailMessageId: `msg-other-${Math.random().toString(36).slice(2)}`,
        gmailThreadId: 'thread-other',
        fromAddress: 'x@example.com',
        subject: 'Theirs',
        snippet: 'Not mine.',
        receivedAt: new Date(),
        extracted: {},
        category: 'CONFIRMATION',
        confidence: 0.5,
        state: 'PENDING',
      },
    })

    sessionState.userId = mine
    const result = await dismissAllPending()
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.message).toMatch(/2 items/)

    expect(await db.reviewItem.count({ where: { userId: otherId, state: 'PENDING' } })).toBe(1)
  })
})
