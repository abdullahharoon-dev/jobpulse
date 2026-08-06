import 'dotenv/config'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { db } from '@/lib/db'
import { TRIGRAM_FLOOR, findMatch } from '@/lib/match'
import { normalizeCompany, normalizeCompanyCompact, normalizeTitle } from '@/lib/normalize'
import { AUTO_APPLY_THRESHOLD } from '@/lib/transitions'

/**
 * Matcher tests run against the real local Postgres, because the fuzzy signal is
 * a pg_trgm query — mocking it would test a fake.
 *
 * Fixtures are created under a dedicated user so they cannot collide with the
 * seed data or with the CRUD integration tests.
 */

let userId: string
const ids: Record<string, string> = {}

async function makeApplication(
  key: string,
  company: string,
  title: string,
  url: string | null = null,
) {
  const row = await db.application.create({
    data: {
      userId,
      company,
      companyNormalized: normalizeCompany(company),
      companyCompact: normalizeCompanyCompact(company),
      title,
      titleNormalized: normalizeTitle(title),
      url,
    },
  })
  ids[key] = row.id
  return row
}

beforeAll(async () => {
  const user = await db.user.create({
    data: { email: `match-test-${Date.now()}@jobpulse.local`, name: 'Match Test' },
  })
  userId = user.id

  await makeApplication('techcorpSenior', 'TechCorp, Inc.', 'Senior Frontend Engineer', 'https://techcorp.com/careers/senior-frontend')
  await makeApplication('techcorpStaff', 'TechCorp', 'Staff Engineer, Platform', 'https://techcorp.com/careers/staff-platform')
  await makeApplication('globex', 'Globex Corporation', 'Frontend Engineer', 'https://boards.greenhouse.io/globex/jobs/1')
  await makeApplication('northwindSystems', 'Northwind Systems', 'Frontend Engineer')
  await makeApplication('northwindSolutions', 'Northwind Solutions', 'Full Stack Developer')
  await makeApplication('acme', 'Acme GmbH', 'TypeScript Engineer', 'https://acme.example.com/jobs/ts')

  // A prior EMAIL-sourced event, so the thread signal has something to find.
  await db.timelineEvent.create({
    data: {
      applicationId: ids.globex!,
      type: 'STATUS_CHANGE',
      description: 'Applied',
      source: 'EMAIL',
      gmailThreadId: 'thread-globex-known',
      gmailMessageId: 'msg-globex-1',
      toStatus: 'APPLIED',
    },
  })
})

afterAll(async () => {
  await db.user.delete({ where: { id: userId } })
  await db.$disconnect()
})

describe('signal 1: same Gmail thread', () => {
  it('wins outright, ignoring a contradictory company', () => {
    // The whole value of the thread signal: it is right even when extraction is
    // wrong, because a reply in the thread is definitionally the same
    // conversation.
    return findMatch({
      userId,
      company: 'Completely Different Company',
      jobTitle: 'Something Else',
      from: 'Someone <someone@unrelated.example.com>',
      threadId: 'thread-globex-known',
    }).then((result) => {
      expect(result.signal).toBe('THREAD')
      expect(result.applicationId).toBe(ids.globex)
      expect(result.confidence).toBe(1)
      expect(result.reason).toMatch(/same email thread/i)
    })
  })

  it('clears the auto-apply threshold on its own', async () => {
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: null,
      from: 'x@y.com',
      threadId: 'thread-globex-known',
    })
    expect(result.confidence).toBeGreaterThanOrEqual(AUTO_APPLY_THRESHOLD)
  })

  it('falls through when the thread is unknown', async () => {
    const result = await findMatch({
      userId,
      company: 'Acme',
      jobTitle: 'TypeScript Engineer',
      from: 'x@unknown.example.com',
      threadId: 'thread-never-seen',
    })
    expect(result.signal).not.toBe('THREAD')
  })

  it('does not match another user’s thread', async () => {
    const other = await db.user.create({
      data: { email: `other-match-${Date.now()}@jobpulse.local` },
    })
    const result = await findMatch({
      userId: other.id,
      company: null,
      jobTitle: null,
      from: 'x@y.com',
      threadId: 'thread-globex-known',
    })
    expect(result.applicationId).toBeNull()
    await db.user.delete({ where: { id: other.id } })
  })
})

describe('signal 2: sender domain matches the posting URL', () => {
  it('matches a corporate sender to the saved posting', async () => {
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: 'TypeScript Engineer',
      from: 'Careers <careers@acme.example.com>',
      threadId: null,
    })
    expect(result.signal).toBe('URL_DOMAIN')
    expect(result.applicationId).toBe(ids.acme)
  })

  it('matches a subdomain sender to the parent posting domain', async () => {
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: 'TypeScript Engineer',
      from: 'Careers <no-reply@mail.acme.example.com>',
      threadId: null,
    })
    expect(result.signal).toBe('URL_DOMAIN')
    expect(result.applicationId).toBe(ids.acme)
  })

  it('NEVER uses an ATS sender domain as a company signal', async () => {
    // Globex's posting URL is on greenhouse.io. If the matcher treated the
    // sender domain as meaningful, every Greenhouse email in the account would
    // attach itself to Globex.
    const result = await findMatch({
      userId,
      company: 'Northwind Systems',
      jobTitle: 'Frontend Engineer',
      from: 'Northwind Systems via Greenhouse <no-reply@greenhouse.io>',
      threadId: null,
    })
    expect(result.applicationId).toBe(ids.northwindSystems)
    expect(result.signal).not.toBe('URL_DOMAIN')
  })

  it('asks rather than guessing when one domain covers several applications', async () => {
    // Both TechCorp roles live on techcorp.com, and the title given matches
    // neither closely enough to separate them.
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: null,
      from: 'Dana <dana@techcorp.com>',
      threadId: null,
    })
    expect(result.applicationId).toBeNull()
    expect(result.ambiguousCount).toBe(2)
    expect(result.reason).toMatch(/which one/i)
  })

  it('separates two roles at one domain when the title is decisive', async () => {
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: 'Staff Engineer, Platform',
      from: 'Dana <dana@techcorp.com>',
      threadId: null,
    })
    expect(result.applicationId).toBe(ids.techcorpStaff)
  })
})

describe('signal 3: exact normalised company', () => {
  it('recovers the employer from an ATS display name', async () => {
    // The company is nowhere in the domain — only "Acme via Greenhouse".
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: 'TypeScript Engineer',
      from: 'Acme via Greenhouse <no-reply@greenhouse.io>',
      threadId: null,
    })
    expect(result.applicationId).toBe(ids.acme)
  })

  it('asks when two applications share the company and the title cannot separate them', async () => {
    const result = await findMatch({
      userId,
      company: 'TechCorp',
      jobTitle: null,
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.applicationId).toBeNull()
    expect(result.ambiguousCount).toBe(2)
  })

  it('uses the title to separate two roles at the same company', async () => {
    const senior = await findMatch({
      userId,
      company: 'TechCorp',
      jobTitle: 'Senior Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(senior.applicationId).toBe(ids.techcorpSenior)

    const staff = await findMatch({
      userId,
      company: 'TechCorp',
      jobTitle: 'Staff Engineer, Platform',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(staff.applicationId).toBe(ids.techcorpStaff)
  })
})

describe('both company forms are needed', () => {
  it('unifies a spaced suffix with a fused one ("Tech Corp" = "TechCorp")', async () => {
    // Only the compact form catches this. The suffix-stripped form turns
    // "Tech Corp" into "tech", which matches nothing — the bug that motivated
    // adding the second column.
    const result = await findMatch({
      userId,
      company: 'Tech Corp',
      jobTitle: 'Senior Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.signal).toBe('EXACT_COMPANY')
    expect(result.applicationId).toBe(ids.techcorpSenior)
  })

  it('unifies a spelled-out suffix with none ("Globex Corp." = "Globex Corporation")', async () => {
    // Only the suffix-stripped form catches this: the compact forms are
    // "globexcorp" and "globexcorporation", which are not equal.
    const result = await findMatch({
      userId,
      company: 'Globex Corp.',
      jobTitle: 'Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.signal).toBe('EXACT_COMPANY')
    expect(result.applicationId).toBe(ids.globex)
  })
})

describe('signal 4: fuzzy company', () => {
  it('matches a genuine typo', async () => {
    // Doubled letter — matches neither form exactly, so this is the real fuzzy
    // path rather than an exact hit in disguise.
    const result = await findMatch({
      userId,
      company: 'TechCorpp',
      jobTitle: 'Senior Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.signal).toBe('FUZZY_COMPANY')
    expect(result.applicationId).toBe(ids.techcorpSenior)
  })

  it('never clears the auto-apply threshold, so a fuzzy match is always confirmed', async () => {
    // The design guarantee: fuzzy alone can suggest, never act.
    const result = await findMatch({
      userId,
      company: 'TechCorpp',
      jobTitle: 'Senior Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.signal).toBe('FUZZY_COMPANY')
    expect(result.confidence).toBeLessThan(AUTO_APPLY_THRESHOLD)
    expect(result.confidence).toBeGreaterThan(0.4)
  })

  it('does not confuse Northwind Solutions with Northwind Systems', async () => {
    // Verified against the seeded data: these score 0.407, just under the 0.45
    // floor. A margin of 0.043 is why fuzzy is never trusted to auto-apply.
    const result = await findMatch({
      userId,
      company: 'Northwind Solutions',
      jobTitle: 'Full Stack Developer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.applicationId).toBe(ids.northwindSolutions)
  })

  it('returns no match for an unrelated company', async () => {
    const result = await findMatch({
      userId,
      company: 'Zzyzx Unrelated Holdings',
      jobTitle: 'Chef',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(result.applicationId).toBeNull()
    expect(result.signal).toBe('NONE')
  })

  it('keeps the trigram floor above the known false-positive score', async () => {
    expect(TRIGRAM_FLOOR).toBeGreaterThan(0.407)
  })
})

describe('no usable signal', () => {
  it('reports plainly when the company cannot be determined', async () => {
    const result = await findMatch({
      userId,
      company: null,
      jobTitle: null,
      from: 'no-reply@greenhouse.io',
      threadId: null,
    })
    expect(result.applicationId).toBeNull()
    expect(result.reason).toMatch(/could not tell|no application/i)
  })

  it('says so when the user has no applications at all', async () => {
    const empty = await db.user.create({
      data: { email: `empty-${Date.now()}@jobpulse.local` },
    })
    const result = await findMatch({
      userId: empty.id,
      company: 'TechCorp',
      jobTitle: 'Engineer',
      from: 'x@techcorp.com',
      threadId: null,
    })
    expect(result.applicationId).toBeNull()
    expect(result.reason).toMatch(/no applications yet/i)
    await db.user.delete({ where: { id: empty.id } })
  })
})

describe('signal priority', () => {
  it('prefers thread over domain over exact over fuzzy', async () => {
    const common = { userId, jobTitle: 'Frontend Engineer' as string | null }

    // All four signals available at once — thread must win.
    const thread = await findMatch({
      ...common,
      company: 'TechCorp',
      from: 'Dana <dana@techcorp.com>',
      threadId: 'thread-globex-known',
    })
    expect(thread.signal).toBe('THREAD')

    // No thread: domain beats the company name.
    const domain = await findMatch({
      ...common,
      jobTitle: 'TypeScript Engineer',
      company: 'Globex Corporation',
      from: 'Careers <careers@acme.example.com>',
      threadId: null,
    })
    expect(domain.signal).toBe('URL_DOMAIN')
    expect(domain.applicationId).toBe(ids.acme)
  })

  it('assigns confidence in descending order of signal strength', async () => {
    const thread = await findMatch({
      userId,
      company: null,
      jobTitle: null,
      from: 'x@y.com',
      threadId: 'thread-globex-known',
    })
    const domain = await findMatch({
      userId,
      company: null,
      jobTitle: 'TypeScript Engineer',
      from: 'careers@acme.example.com',
      threadId: null,
    })
    const exact = await findMatch({
      userId,
      company: 'Globex Corporation',
      jobTitle: 'Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    const fuzzy = await findMatch({
      userId,
      // A real typo, so this exercises the fuzzy path rather than an exact hit.
      company: 'TechCorpp',
      jobTitle: 'Senior Frontend Engineer',
      from: 'x@elsewhere.example.com',
      threadId: null,
    })
    expect(fuzzy.signal).toBe('FUZZY_COMPANY')

    expect(thread.confidence).toBeGreaterThan(domain.confidence)
    expect(domain.confidence).toBeGreaterThan(exact.confidence)
    expect(exact.confidence).toBeGreaterThan(fuzzy.confidence)
  })
})
