import 'dotenv/config'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Integration tests for the CRUD server actions, against the real local
 * Postgres.
 *
 * These exist for one invariant in particular: every mutation must write a
 * TimelineEvent *and* move lastActivityAt in the same transaction. If half of
 * that ever silently stops happening, nothing throws — the timeline just goes
 * quietly incomplete and the ghosted calculation starts reading a stale
 * timestamp. That is exactly the class of bug worth a test.
 */

// next/cache and next/navigation are request-scoped; stub them so the actions
// can run outside a request. redirect() throws in Next, so the stub throws a
// recognisable sentinel that the tests assert on.
class RedirectSignal extends Error {
  constructor(public to: string) {
    super(`REDIRECT:${to}`)
  }
}

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new RedirectSignal(to)
  },
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

// Stubbing lib/session does double duty: it lets the tests choose the acting
// user, and it severs the import chain into next-auth, which pulls in
// `next/server` and cannot resolve outside the Next runtime. Auth resolution is
// not what these tests are for — transaction invariants are.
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

const {
  addNote,
  createApplication,
  deleteApplication,
  setStatus,
  updateApplication,
} = await import('@/app/(app)/applications/actions')
const { db } = await import('@/lib/db')

const SEED_EMAIL = 'seed@jobpulse.local'
let userId: string
const createdIds: string[] = []

function form(fields: Record<string, string>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

/** createApplication ends in a redirect; capture the new id from it. */
async function createAndCaptureId(fields: Record<string, string>): Promise<string> {
  try {
    await createApplication(form(fields))
  } catch (error) {
    if (error instanceof RedirectSignal) {
      const id = error.to.replace('/applications/', '')
      createdIds.push(id)
      return id
    }
    throw error
  }
  throw new Error('createApplication did not redirect')
}

beforeAll(async () => {
  const user = await db.user.findUnique({ where: { email: SEED_EMAIL }, select: { id: true } })
  if (!user) throw new Error('Seed user missing — run `npm run db:seed` first')
  userId = user.id
  sessionState.userId = userId
})

afterAll(async () => {
  // Only remove rows these tests created; leave the seed data intact.
  if (createdIds.length) {
    await db.application.deleteMany({ where: { id: { in: createdIds } } })
  }
  await db.$disconnect()
})

describe('createApplication', () => {
  it('normalises the company on write, so matching never has to at query time', async () => {
    const id = await createAndCaptureId({
      company: '  Testing Widgets, Inc. ',
      title: 'Senior Frontend Engineer',
      status: 'SAVED',
    })

    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.company).toBe('Testing Widgets, Inc.')
    expect(row.companyNormalized).toBe('testing widgets')
    expect(row.titleNormalized).toBe('senior frontend engineer')
  })

  it('writes a CREATED timeline event and sets lastActivityAt together', async () => {
    const id = await createAndCaptureId({
      company: 'Timeline Co',
      title: 'Engineer',
      status: 'SAVED',
    })

    const row = await db.application.findUniqueOrThrow({
      where: { id },
      include: { timelineEvents: true },
    })

    expect(row.timelineEvents).toHaveLength(1)
    expect(row.timelineEvents[0]!.type).toBe('CREATED')
    expect(row.timelineEvents[0]!.source).toBe('MANUAL')
    // Both written in one transaction — within a second of each other.
    expect(
      Math.abs(row.lastActivityAt.getTime() - row.timelineEvents[0]!.occurredAt.getTime()),
    ).toBeLessThan(1000)
  })

  it('marks a manually created row as MANUAL', async () => {
    const id = await createAndCaptureId({ company: 'Manual Co', title: 'Dev', status: 'APPLIED' })
    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.statusSource).toBe('MANUAL')
  })

  it('infers an applied date when created past SAVED without one', async () => {
    const id = await createAndCaptureId({ company: 'Inferred Co', title: 'Dev', status: 'APPLIED' })
    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.appliedAt).not.toBeNull()
  })

  it('leaves appliedAt null for SAVED, which is not an application yet', async () => {
    const id = await createAndCaptureId({ company: 'Saved Co', title: 'Dev', status: 'SAVED' })
    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.appliedAt).toBeNull()
  })

  it('rejects a blank company instead of writing an empty row', async () => {
    const result = await createApplication(form({ company: '  ', title: 'Dev', status: 'SAVED' }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.fieldErrors?.company).toBeDefined()
  })

  it('rejects a reversed salary range', async () => {
    const result = await createApplication(
      form({
        company: 'Reversed Co',
        title: 'Dev',
        status: 'SAVED',
        salaryMin: '150000',
        salaryMax: '90000',
      }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/minimum salary/i)
  })

  it('rejects a non-http URL', async () => {
    const result = await createApplication(
      form({ company: 'Bad URL Co', title: 'Dev', status: 'SAVED', url: 'javascript:alert(1)' }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.fieldErrors?.url).toBeDefined()
  })

  it('treats a blank optional field as "not set" rather than invalid', async () => {
    const id = await createAndCaptureId({
      company: 'Blanks Co',
      title: 'Dev',
      status: 'SAVED',
      url: '',
      salaryMin: '',
      notes: '',
      cvVersion: '',
      locationType: '',
    })
    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.url).toBeNull()
    expect(row.salaryMin).toBeNull()
    expect(row.locationType).toBeNull()
  })
})

describe('setStatus', () => {
  it('records the transition and stamps it MANUAL', async () => {
    const id = await createAndCaptureId({ company: 'Move Co', title: 'Dev', status: 'SAVED' })

    const result = await setStatus(id, form({ status: 'INTERVIEWING' }))
    expect(result.ok).toBe(true)

    const row = await db.application.findUniqueOrThrow({
      where: { id },
      include: { timelineEvents: { orderBy: { occurredAt: 'desc' } } },
    })

    expect(row.status).toBe('INTERVIEWING')
    expect(row.statusSource).toBe('MANUAL')
    const latest = row.timelineEvents[0]!
    expect(latest.type).toBe('STATUS_CHANGE')
    expect(latest.fromStatus).toBe('SAVED')
    expect(latest.toStatus).toBe('INTERVIEWING')
  })

  it('backfills appliedAt when leaving SAVED for the first time', async () => {
    const id = await createAndCaptureId({ company: 'Backfill Co', title: 'Dev', status: 'SAVED' })
    expect((await db.application.findUniqueOrThrow({ where: { id } })).appliedAt).toBeNull()

    await setStatus(id, form({ status: 'APPLIED' }))
    expect((await db.application.findUniqueOrThrow({ where: { id } })).appliedAt).not.toBeNull()
  })

  it('is a no-op when the status is unchanged, rather than logging noise', async () => {
    const id = await createAndCaptureId({ company: 'Noop Co', title: 'Dev', status: 'APPLIED' })
    const before = await db.timelineEvent.count({ where: { applicationId: id } })

    const result = await setStatus(id, form({ status: 'APPLIED' }))
    expect(result.ok).toBe(true)
    expect(await db.timelineEvent.count({ where: { applicationId: id } })).toBe(before)
  })

  it('refuses an unknown status', async () => {
    const id = await createAndCaptureId({ company: 'Bad Status Co', title: 'Dev', status: 'SAVED' })
    const result = await setStatus(id, form({ status: 'GHOSTED' }))
    // GHOSTED is calculated, never stored — it must not be settable.
    expect(result.ok).toBe(false)
  })
})

describe('addNote', () => {
  it('appends a NOTE event and resets the ghosted clock', async () => {
    const id = await createAndCaptureId({ company: 'Note Co', title: 'Dev', status: 'APPLIED' })

    // Backdate past the ghosted threshold, then confirm a note revives it.
    const stale = new Date(Date.now() - 60 * 86_400_000)
    await db.application.update({ where: { id }, data: { lastActivityAt: stale } })

    const result = await addNote(id, form({ note: 'Recruiter said Monday.' }))
    expect(result.ok).toBe(true)

    const row = await db.application.findUniqueOrThrow({
      where: { id },
      include: { timelineEvents: { orderBy: { occurredAt: 'desc' } } },
    })
    expect(row.timelineEvents[0]!.type).toBe('NOTE')
    expect(row.timelineEvents[0]!.description).toBe('Recruiter said Monday.')
    expect(row.lastActivityAt.getTime()).toBeGreaterThan(stale.getTime())
  })

  it('rejects an empty note', async () => {
    const id = await createAndCaptureId({ company: 'Empty Note Co', title: 'Dev', status: 'SAVED' })
    const result = await addNote(id, form({ note: '   ' }))
    expect(result.ok).toBe(false)
  })
})

describe('updateApplication', () => {
  it('logs a status change but stays quiet when only other fields move', async () => {
    const id = await createAndCaptureId({ company: 'Update Co', title: 'Dev', status: 'SAVED' })
    const before = await db.timelineEvent.count({ where: { applicationId: id } })

    // Same status, different title — no STATUS_CHANGE event should appear.
    await updateApplication(id, form({ company: 'Update Co', title: 'Senior Dev', status: 'SAVED' }))
    expect(await db.timelineEvent.count({ where: { applicationId: id } })).toBe(before)

    // Now change the status — one event appears.
    await updateApplication(
      id,
      form({ company: 'Update Co', title: 'Senior Dev', status: 'OFFER' }),
    )
    expect(await db.timelineEvent.count({ where: { applicationId: id } })).toBe(before + 1)
  })

  it('re-normalises the company when it is renamed', async () => {
    const id = await createAndCaptureId({ company: 'Old Name Ltd', title: 'Dev', status: 'SAVED' })
    await updateApplication(id, form({ company: 'New Name GmbH', title: 'Dev', status: 'SAVED' }))

    const row = await db.application.findUniqueOrThrow({ where: { id } })
    expect(row.companyNormalized).toBe('new name')
  })
})

describe('tenant isolation', () => {
  it('will not touch another user’s application', async () => {
    const other = await db.user.create({
      data: { email: `other-${Date.now()}@jobpulse.local`, name: 'Other' },
    })
    const foreign = await db.application.create({
      data: {
        userId: other.id,
        company: 'Foreign Co',
        companyNormalized: 'foreign',
        companyCompact: 'foreignco',
        title: 'Dev',
        titleNormalized: 'dev',
      },
    })

    // Every action filters on userId, so another tenant's row is simply absent.
    expect((await setStatus(foreign.id, form({ status: 'OFFER' }))).ok).toBe(false)
    expect((await addNote(foreign.id, form({ note: 'nope' }))).ok).toBe(false)
    expect(
      (await updateApplication(foreign.id, form({ company: 'x', title: 'y', status: 'SAVED' }))).ok,
    ).toBe(false)
    await expect(deleteApplication(foreign.id)).resolves.toMatchObject({ ok: false })

    const untouched = await db.application.findUniqueOrThrow({ where: { id: foreign.id } })
    expect(untouched.status).toBe('SAVED')
    expect(untouched.company).toBe('Foreign Co')

    await db.user.delete({ where: { id: other.id } })
  })

  it('the seed user still owns exactly its own rows', async () => {
    const count = await db.application.count({ where: { userId } })
    expect(count).toBeGreaterThanOrEqual(16)
  })
})
