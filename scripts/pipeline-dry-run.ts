import 'dotenv/config'

import { PrismaPg } from '@prisma/adapter-pg'

import { PrismaClient } from '../generated/prisma/client'
import { prefilter } from '../lib/gmail/prefilter'
import { companyFromDisplayName, parseSender } from '../lib/gmail/sender'
import { normalizeCompany, normalizeCompanyCompact } from '../lib/normalize'
import { combineConfidence, decide } from '../lib/transitions'
import { EMAIL_FIXTURES } from '../test/fixtures/emails'

/**
 * Offline pipeline walk-through.
 *
 * Runs the fixture corpus through prefilter → match → decide against the real
 * database and prints the decision for each email, with no Gmail connection and
 * no LLM calls: Stage B's output is taken from each fixture's expected category,
 * so this exercises the parts of the funnel that hold the actual logic.
 *
 * Useful for seeing the whole chain's behaviour at a glance, and for checking a
 * rule change against every hard case at once.
 *
 *   npm run pipeline:dry-run
 */

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
})

const SEED_EMAIL = 'seed@jobpulse.local'

const PAD = 26

function label(text: string, width = PAD): string {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width)
}

async function main() {
  const user = await db.user.findUnique({ where: { email: SEED_EMAIL }, select: { id: true } })
  if (!user) throw new Error('Seed user missing — run `npm run db:seed` first')

  const applications = await db.application.findMany({
    where: { userId: user.id },
    select: {
      id: true,
      company: true,
      companyNormalized: true,
      companyCompact: true,
      title: true,
      status: true,
      statusSource: true,
      url: true,
    },
  })

  console.log(`\nPipeline dry run — ${EMAIL_FIXTURES.length} fixtures, ${applications.length} applications\n`)
  console.log(`${label('FIXTURE')} ${label('PREFILTER', 10)} ${label('MATCH', 20)} ${label('DECISION', 12)} DETAIL`)
  console.log('-'.repeat(120))

  const tally: Record<string, number> = {}

  for (const fixture of EMAIL_FIXTURES) {
    const filtered = prefilter({
      from: fixture.from,
      subject: fixture.subject,
      snippet: fixture.snippet,
      headers: fixture.headers,
      labelIds: fixture.labelIds,
    })

    if (!filtered.pass) {
      tally.droppedByPrefilter = (tally.droppedByPrefilter ?? 0) + 1
      console.log(
        `${label(fixture.id)} ${label('DROP', 10)} ${label('—', 20)} ${label('—', 12)} ${filtered.reason}`,
      )
      continue
    }

    if (fixture.expectCategory === 'IGNORE') {
      // Stage A's job: passed the free filter, but is not about the user's own
      // application. Recorded so the funnel's shape stays visible.
      tally.droppedByStageA = (tally.droppedByStageA ?? 0) + 1
      console.log(
        `${label(fixture.id)} ${label('pass', 10)} ${label('—', 20)} ${label('STAGE A DROP', 12)} not about your own application`,
      )
      continue
    }

    // Stand in for Stage B using the fixture's expected extraction.
    const extractedCompany = fixture.expectCompany ?? companyFromDisplayName(parseSender(fixture.from).name)
    const normalized = normalizeCompany(extractedCompany)
    const compact = normalizeCompanyCompact(extractedCompany)

    const matched = applications.find(
      (application) =>
        (normalized !== '' &&
          (application.companyNormalized === normalized || application.companyCompact === normalized)) ||
        (compact !== '' &&
          (application.companyCompact === compact || application.companyNormalized === compact)),
    )

    if (!matched) {
      tally.noMatch = (tally.noMatch ?? 0) + 1
      console.log(
        `${label(fixture.id)} ${label('pass', 10)} ${label('no match', 20)} ${label('REVIEW', 12)} nothing matches "${extractedCompany}"`,
      )
      continue
    }

    const confidence = combineConfidence(0.9, 0.9)
    const decision = decide({
      current: matched.status,
      statusSource: matched.statusSource,
      category: fixture.expectCategory,
      confidence,
    })

    tally[decision.action] = (tally[decision.action] ?? 0) + 1
    console.log(
      `${label(fixture.id)} ${label('pass', 10)} ${label(matched.company, 20)} ${label(decision.action, 12)} ${decision.reason}`,
    )
  }

  console.log('-'.repeat(120))
  console.log('\nFunnel:')
  for (const [key, value] of Object.entries(tally)) {
    console.log(`  ${key.padEnd(22)} ${value}`)
  }
  console.log()
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
