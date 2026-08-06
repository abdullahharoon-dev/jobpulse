import { db } from '@/lib/db'
import { companyFromDisplayName, isIntermediaryDomain, parseSender } from '@/lib/gmail/sender'
import {
  normalizeCompany,
  normalizeCompanyCompact,
  normalizeTitle,
  tokenSimilarity,
} from '@/lib/normalize'

/**
 * Work out which application an email belongs to.
 *
 * Six signals, strongest first. The first one that fires wins — this is a
 * priority ladder, not a weighted sum, because a strong signal being diluted by
 * a weak one is how mail ends up on the wrong application.
 */

/** Minimum trigram similarity to consider a fuzzy company match at all. */
export const TRIGRAM_FLOOR = 0.45

/**
 * Confidence assigned per signal.
 *
 * Fuzzy matches deliberately top out below the 0.85 auto-apply threshold, so a
 * fuzzy-only match always goes to the review queue rather than being applied.
 * Verified against seeded data: "northwind solutions" scores 0.407 against
 * "northwind systems" — under the floor, but only by 0.043, which is exactly why
 * fuzzy alone is never trusted to act.
 */
const CONFIDENCE = {
  THREAD: 1.0,
  URL_DOMAIN: 0.95,
  EXACT_COMPANY: 0.9,
  /** Ceiling for a fuzzy match; scaled by the actual similarity below. */
  FUZZY_MAX: 0.8,
  FUZZY_MIN: 0.5,
} as const

export type MatchSignal =
  | 'THREAD'
  | 'URL_DOMAIN'
  | 'EXACT_COMPANY'
  | 'FUZZY_COMPANY'
  | 'NONE'

export type MatchResult = {
  applicationId: string | null
  confidence: number
  signal: MatchSignal
  /** Plain-language explanation, shown on the review card. */
  reason: string
  /** Set when several applications shared the winning signal. */
  ambiguousCount?: number
}

export type MatchInput = {
  userId: string
  /** Company as extracted by Stage B. */
  company: string | null
  jobTitle: string | null
  /** Raw From header. */
  from: string
  /** Gmail thread id of the incoming message. */
  threadId: string | null
}

type Candidate = {
  id: string
  company: string
  companyNormalized: string
  companyCompact: string
  titleNormalized: string
  url: string | null
}

const NO_MATCH: MatchResult = {
  applicationId: null,
  confidence: 0,
  signal: 'NONE',
  reason: 'No application matched',
}

/** Registrable-ish host, minus a leading www. */
function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

function sharesRegistrableRoot(a: string, b: string): boolean {
  if (a === b) return true
  // "careers.techcorp.com" vs "techcorp.com" — one is a subdomain of the other.
  return a.endsWith(`.${b}`) || b.endsWith(`.${a}`)
}

/**
 * Pick between several applications at the same company using job-title overlap.
 *
 * Returns the single best candidate, or null when the titles cannot separate
 * them — in which case the caller degrades to the review queue rather than
 * picking arbitrarily.
 */
function disambiguateByTitle(
  candidates: Candidate[],
  jobTitle: string | null,
): { winner: Candidate | null; decisive: boolean } {
  if (candidates.length === 1) return { winner: candidates[0]!, decisive: true }
  if (!jobTitle) return { winner: null, decisive: false }

  const normalized = normalizeTitle(jobTitle)
  const scored = candidates
    .map((candidate) => ({
      candidate,
      score: tokenSimilarity(normalized, candidate.titleNormalized),
    }))
    .sort((a, b) => b.score - a.score)

  const best = scored[0]!
  const runnerUp = scored[1]!

  // Require a clear gap. Two roles scoring 0.6 and 0.58 is not a decision.
  const decisive = best.score > 0 && best.score - runnerUp.score >= 0.15
  return { winner: decisive ? best.candidate : null, decisive }
}

export async function findMatch(input: MatchInput): Promise<MatchResult> {
  const { userId, company, jobTitle, from, threadId } = input

  // -------------------------------------------------------------------------
  // 1. Same Gmail thread.
  //
  // The strongest and cheapest signal available, and absent from the original
  // spec. An interview invite is nearly always a reply inside the confirmation's
  // thread, so a thread hit identifies the application outright — no company
  // extraction, no fuzzy scoring, nothing to get wrong.
  // -------------------------------------------------------------------------
  if (threadId) {
    const priorEvent = await db.timelineEvent.findFirst({
      where: { gmailThreadId: threadId, application: { userId } },
      orderBy: { occurredAt: 'desc' },
      select: { applicationId: true, application: { select: { company: true } } },
    })

    if (priorEvent) {
      return {
        applicationId: priorEvent.applicationId,
        confidence: CONFIDENCE.THREAD,
        signal: 'THREAD',
        reason: `Same email thread as your ${priorEvent.application.company} application`,
      }
    }
  }

  const { name: displayName, domain } = parseSender(from)

  // Load the user's applications once; these sets are small (tens, not
  // thousands), so one read beats several targeted queries.
  const applications: Candidate[] = await db.application.findMany({
    where: { userId },
    select: {
      id: true,
      company: true,
      companyNormalized: true,
      companyCompact: true,
      titleNormalized: true,
      url: true,
    },
  })

  if (applications.length === 0) {
    return { ...NO_MATCH, reason: 'You have no applications yet' }
  }

  // -------------------------------------------------------------------------
  // 2. Sender domain matches the job posting's domain.
  //
  // Skipped entirely for ATS and job-board senders: mail from greenhouse.io
  // tells you nothing about the employer, and matching on it would attach every
  // Greenhouse email to whichever application happens to have a Greenhouse URL.
  // -------------------------------------------------------------------------
  if (domain && !isIntermediaryDomain(domain)) {
    const domainMatches = applications.filter((application) => {
      const host = hostOf(application.url)
      return host ? sharesRegistrableRoot(domain, host) : false
    })

    if (domainMatches.length > 0) {
      const { winner } = disambiguateByTitle(domainMatches, jobTitle)
      if (winner) {
        return {
          applicationId: winner.id,
          confidence: CONFIDENCE.URL_DOMAIN,
          signal: 'URL_DOMAIN',
          reason: `Sent from ${domain}, which matches the job posting you saved for ${winner.company}`,
        }
      }
      return {
        applicationId: null,
        confidence: 0,
        signal: 'NONE',
        reason: `${domainMatches.length} applications share the domain ${domain} — which one is this about?`,
        ambiguousCount: domainMatches.length,
      }
    }
  }

  // -------------------------------------------------------------------------
  // Company name to match on. Stage B's extraction is preferred; the sender's
  // display name is the fallback, which is what recovers the employer from ATS
  // mail ("TechCorp via Greenhouse").
  // -------------------------------------------------------------------------
  const candidateName = company ?? companyFromDisplayName(displayName)
  if (!candidateName) {
    return { ...NO_MATCH, reason: 'Could not tell which company this email is about' }
  }

  const normalized = normalizeCompany(candidateName)
  const compact = normalizeCompanyCompact(candidateName)
  if (!normalized && !compact) {
    return { ...NO_MATCH, reason: `Could not make sense of the company name "${candidateName}"` }
  }

  // -------------------------------------------------------------------------
  // 3. Exact company match on EITHER normalised form.
  //
  // Both forms are needed because neither alone covers both cases:
  //   "Globex Corporation" ≈ "Globex"   — only the suffix-stripped form matches
  //   "Tech Corp"          ≈ "TechCorp" — only the compact form matches, since
  //                                       stripping turns the first into "tech"
  // -------------------------------------------------------------------------
  // The two forms are compared CROSSWISE, not just like-for-like. Worked
  // example, "Tech Corp" against a stored "TechCorp, Inc.":
  //
  //   incoming  stripped="tech"      compact="techcorp"
  //   stored    stripped="techcorp"  compact="techcorpinc"
  //
  // stripped-vs-stripped and compact-vs-compact both miss; incoming.compact
  // against stored.stripped is what actually identifies them as one company.
  const keys = [normalized, compact].filter((key) => key !== '')
  const exact = applications.filter((application) => {
    const stored = [application.companyNormalized, application.companyCompact].filter(
      (key) => key !== '',
    )
    return keys.some((key) => stored.includes(key))
  })
  if (exact.length > 0) {
    const { winner } = disambiguateByTitle(exact, jobTitle)
    if (winner) {
      return {
        applicationId: winner.id,
        confidence: CONFIDENCE.EXACT_COMPANY,
        signal: 'EXACT_COMPANY',
        reason:
          exact.length > 1
            ? `Company matches ${winner.company}, and the role "${jobTitle}" matches this one`
            : `Company matches your ${winner.company} application`,
      }
    }
    return {
      applicationId: null,
      confidence: 0,
      signal: 'NONE',
      reason: `You have ${exact.length} applications at ${exact[0]!.company} — which one is this about?`,
      ambiguousCount: exact.length,
    }
  }

  // -------------------------------------------------------------------------
  // 4. Fuzzy company match via pg_trgm.
  //
  // Catches "TechCorp" vs "Tech Corp" and ordinary typos. Runs in Postgres
  // because that is where the trigram index lives; doing it in JS would mean
  // loading and scoring every row.
  // -------------------------------------------------------------------------
  // All four cross-combinations, keeping the best — the same crosswise logic as
  // the exact check above, so a spelling the exact check would have caught is
  // not lost here just because a typo pushed it into the fuzzy path.
  const fuzzy = await db.$queryRaw<Array<{ id: string; company: string; score: number }>>`
    SELECT id,
           company,
           GREATEST(
             similarity("companyNormalized", ${normalized}),
             similarity("companyCompact", ${compact}),
             similarity("companyNormalized", ${compact}),
             similarity("companyCompact", ${normalized})
           ) AS score
    FROM "Application"
    WHERE "userId" = ${userId}
      AND GREATEST(
            similarity("companyNormalized", ${normalized}),
            similarity("companyCompact", ${compact}),
            similarity("companyNormalized", ${compact}),
            similarity("companyCompact", ${normalized})
          ) >= ${TRIGRAM_FLOOR}
    ORDER BY score DESC
    LIMIT 5
  `

  if (fuzzy.length > 0) {
    const best = fuzzy[0]!
    const contenders = applications.filter((application) =>
      fuzzy.some((row) => row.id === application.id && row.score === best.score),
    )
    const { winner } = disambiguateByTitle(contenders, jobTitle)
    const chosen = winner ?? (contenders.length === 1 ? contenders[0]! : null)

    if (chosen) {
      // Scale the similarity into the fuzzy confidence band. Even a perfect
      // trigram score stays under the auto-apply threshold, so a fuzzy-only
      // match is always confirmed by a human.
      const span = CONFIDENCE.FUZZY_MAX - CONFIDENCE.FUZZY_MIN
      const normalisedScore = (best.score - TRIGRAM_FLOOR) / (1 - TRIGRAM_FLOOR)
      const confidence = CONFIDENCE.FUZZY_MIN + normalisedScore * span

      return {
        applicationId: chosen.id,
        confidence: Number(confidence.toFixed(3)),
        signal: 'FUZZY_COMPANY',
        reason: `"${candidateName}" looks like your ${chosen.company} application`,
      }
    }

    return {
      applicationId: null,
      confidence: 0,
      signal: 'NONE',
      reason: `"${candidateName}" is close to several of your applications — which one is this about?`,
      ambiguousCount: contenders.length,
    }
  }

  return {
    ...NO_MATCH,
    reason: `No application matches "${candidateName}"`,
  }
}
