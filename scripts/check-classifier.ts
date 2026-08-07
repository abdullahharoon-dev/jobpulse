import 'dotenv/config'

import {
  NO_PROVIDER_MESSAGE,
  configuredProvider,
  getClassifier,
} from '../lib/classify/providers'
import { EMAIL_FIXTURES } from '../test/fixtures/emails'

/**
 * Prove the configured classifier works, on real fixtures.
 *
 *   npm run check:classifier
 *
 * Runs both stages against a handful of emails from the corpus and compares the
 * result with what each fixture is known to be. This is the honest way to judge a
 * model swap: the trap cases (a rejection worded "we have decided to move forward
 * with other candidates", an employer hidden behind Greenhouse) are exactly where
 * a smaller model tends to fail, and they are all in here.
 */

// One of each shape, including the two hardest.
const SAMPLE_IDS = [
  'msg-confirm-greenhouse', // employer hidden behind an ATS
  'msg-rejection-euphemism', // says "move forward" but is a rejection
  'msg-interview-invite',
  'msg-offer',
  'msg-recruiter-outreach',
  'msg-noise-colleague', // passes the prefilter; Stage A must reject it
]

function tick(ok: boolean): string {
  return ok ? 'ok  ' : 'MISS'
}

/**
 * Free tiers cap requests per minute, and this script makes two calls per
 * fixture back to back. Without pacing it trips the limit part-way through and
 * reports errors that look like model problems but are just rate limiting.
 * Override with CHECK_DELAY_MS=0 on a paid tier.
 */
const DELAY_MS = Number(process.env.CHECK_DELAY_MS ?? 4000)
const pause = () => new Promise((resolve) => setTimeout(resolve, DELAY_MS))

/** Surface useful detail from an SDK error — "429 (no body)" explains nothing. */
function describe(error: unknown): string {
  const status = (error as { status?: number } | null)?.status
  const message = error instanceof Error ? error.message : String(error)

  if (status === 429) {
    // "limit: 0" is a different problem wearing the same status code: the key's
    // project has NO free-tier allocation, so waiting will never help. Google
    // Cloud Console projects frequently land in this state; projects created by
    // AI Studio do not.
    if (/limit:\s*0\b/.test(message)) {
      return (
        'quota limit is ZERO for this key — the project has no free tier, so retrying will not help.\n' +
        '         Create a NEW key at https://aistudio.google.com/apikey and let AI Studio create a\n' +
        '         fresh project for it, rather than reusing an existing Google Cloud project.'
      )
    }
    return `${message}  <- rate limited. Free tiers cap requests per minute; raise CHECK_DELAY_MS and retry.`
  }
  if (status === 403) {
    return `${message}  <- forbidden. Usually the daily free quota, or the model is not enabled for this key.`
  }
  if (status === 404) {
    return `${message}  <- model not found for this provider. Check CLASSIFIER_MODEL.`
  }
  return message
}

async function main() {
  const provider = configuredProvider()
  if (!provider) {
    console.log(`\n  ${NO_PROVIDER_MESSAGE}\n`)
    process.exit(1)
  }

  const classifier = getClassifier()
  console.log(
    `\nClassifier check — provider: ${classifier.provider}, model: ${classifier.model}` +
      `\n  output constraint: ${classifier.jsonMode()}` +
      `\n  pacing: ${DELAY_MS}ms between calls\n`,
  )

  const fixtures = SAMPLE_IDS.map((id) => {
    const fixture = EMAIL_FIXTURES.find((f) => f.id === id)
    if (!fixture) throw new Error(`fixture ${id} not found`)
    return fixture
  })

  let stageAWrong = 0
  let categoryWrong = 0
  let companyWrong = 0
  // What the PIPELINE ends up doing, which is the number that matters. A Stage A
  // miss is harmless if Stage B then returns IGNORE, because lib/sync.ts drops
  // IGNORE without touching any application — it just costs one extra call.
  let outcomeWrong = 0
  let wastedStageB = 0
  // Cases that never produced an answer (network, rate limit, out of credits).
  // Tracked separately: an unrun case is NOT a pass, and reporting "all correct"
  // while one errored would be a false clean bill of health.
  let errored = 0

  for (const fixture of fixtures) {
    console.log(`  ${fixture.id}`)
    const shouldBeRelevant = fixture.expectCategory !== 'IGNORE'

    let relevant: boolean
    try {
      const result = await classifier.classifyRelevance({
        from: fixture.from,
        subject: fixture.subject,
        snippet: fixture.snippet,
      })
      relevant = result.relevant
    } catch (error) {
      console.log(`    Stage A ERRORED: ${describe(error)}\n`)
      errored += 1
      continue
    }

    const stageAOk = relevant === shouldBeRelevant
    if (!stageAOk) stageAWrong += 1
    console.log(
      `    ${tick(stageAOk)} stage A relevant=${relevant} (expected ${shouldBeRelevant})`,
    )

    if (!relevant) {
      // Stage A dropped it. Correct outcome iff the email really is irrelevant.
      if (shouldBeRelevant) outcomeWrong += 1
      console.log()
      await pause()
      continue
    }

    await pause()

    try {
      const extracted = await classifier.classifyEmail({
        from: fixture.from,
        subject: fixture.subject,
        body: fixture.body,
      })

      const categoryOk = extracted.category === fixture.expectCategory
      if (!categoryOk) categoryWrong += 1
      console.log(
        `    ${tick(categoryOk)} category=${extracted.category} (expected ${fixture.expectCategory})`,
      )

      // Loose comparison: the model may return "TechCorp" where the fixture says
      // "TechCorp Inc" — normalisation handles that downstream, so only a wholly
      // different company counts as wrong.
      const expectedCompany = fixture.expectCompany?.toLowerCase() ?? null
      const gotCompany = extracted.company?.toLowerCase() ?? null
      const companyOk =
        expectedCompany === null ||
        gotCompany === null ||
        gotCompany.includes(expectedCompany.split(' ')[0]!) ||
        expectedCompany.includes(gotCompany.split(' ')[0]!)
      if (!companyOk) companyWrong += 1
      console.log(
        `    ${tick(companyOk)} company=${extracted.company ?? 'null'} (expected ${fixture.expectCompany ?? 'null'})`,
      )
      console.log(`         confidence=${extracted.confidence}`)

      // Effective pipeline outcome.
      if (!shouldBeRelevant) {
        // Stage A let junk through; Stage B is the second chance.
        if (extracted.category === 'IGNORE') {
          wastedStageB += 1
          console.log('         → pipeline DROPS it (Stage B caught what Stage A missed)')
        } else {
          outcomeWrong += 1
          console.log('         → pipeline would act on junk')
        }
      } else if (!categoryOk) {
        outcomeWrong += 1
      }
    } catch (error) {
      console.log(`    Stage B ERRORED: ${describe(error)}`)
      errored += 1
    }

    console.log()
    await pause()
  }

  const total = fixtures.length
  console.log('  ─────────────────────────────')
  // Reflects any runtime downgrade, so a provider that rejected the strict mode
  // is visible rather than silently weaker.
  console.log(`  output constraint used:  ${classifier.jsonMode()}`)
  console.log(`  PIPELINE OUTCOME wrong:  ${outcomeWrong}/${total}   <- the number that matters`)
  console.log(`  category wrong:          ${categoryWrong}`)
  console.log(`  company wrong:           ${companyWrong}`)
  console.log(`  stage A wrong:           ${stageAWrong}/${total}`)
  if (wastedStageB > 0) {
    console.log(
      `    of which ${wastedStageB} were caught by Stage B — correct outcome, one wasted call each`,
    )
  }

  if (errored > 0) {
    console.log(`  errored (never ran):     ${errored}/${total}`)
  }

  if (errored > 0) {
    console.log(
      `\n  ${errored} case(s) never ran, so this is NOT a full pass. Fix the error above\n` +
        '  and re-run before trusting the numbers.\n',
    )
  } else if (outcomeWrong === 0) {
    console.log('\n  Every sampled email ends up handled correctly. This model is good enough.')
    if (stageAWrong > 0) {
      console.log(
        '  The Stage A misses cost a little money, not correctness — Stage B catches them\n' +
          '  and the pipeline drops the email without touching any application.',
      )
    }
    console.log()
  } else {
    console.log(
      '\n  Some emails would be handled wrongly. Try a larger model with HF_MODEL, e.g.\n' +
        '    HF_MODEL="meta-llama/Llama-3.3-70B-Instruct"\n' +
        '    HF_MODEL="deepseek-ai/DeepSeek-V3-0324"\n' +
        '  Note misses still cannot corrupt data — low confidence routes an email to the\n' +
        '  review queue rather than applying it — but they mean more manual confirming.\n',
    )
  }
}

main().catch((error) => {
  console.error(`\n  ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
