/**
 * Sender parsing and applicant-tracking-system (ATS) recognition.
 *
 * Shared by the prefilter and the matcher, because both need the same answer to
 * "who actually sent this, and does the domain tell me anything about the
 * employer?"
 */

/**
 * Domains belonging to applicant tracking systems — the platforms companies use
 * to send candidate mail on their behalf.
 *
 * These are a strong *relevance* signal (mail from here is almost certainly
 * about a job application) and simultaneously a *useless* company signal: an
 * email from `no-reply@greenhouse.io` says nothing about which employer it
 * concerns. The matcher must never treat these as the company's own domain —
 * see companyFromDisplayName below for where the employer actually hides.
 */
export const ATS_DOMAINS = [
  'greenhouse.io',
  'lever.co',
  'hire.lever.co',
  'ashbyhq.com',
  'myworkday.com',
  'workday.com',
  'myworkdayjobs.com',
  'smartrecruiters.com',
  'workable.com',
  'teamtailor.com',
  'icims.com',
  'taleo.net',
  'jazzhr.com',
  'applytojob.com',
  'breezy.hr',
  'recruitee.com',
  'bamboohr.com',
  'rippling.com',
  'personio.de',
  'jobvite.com',
  'successfactors.com',
  'eightfold.ai',
  'gem.com',
  'ripplematch.com',
  'hiringthing.com',
  'pinpointhq.com',
] as const

/** Job boards — relevant, but likewise say nothing about the employer. */
export const JOB_BOARD_DOMAINS = [
  'linkedin.com',
  'indeed.com',
  'indeedemail.com',
  'glassdoor.com',
  'wellfound.com',
  'angel.co',
  'otta.com',
  'hired.com',
  'dice.com',
  'monster.com',
  'ziprecruiter.com',
  'seek.com.au',
  'naukri.com',
] as const

export type ParsedSender = {
  /** Display name, if the From header had one. */
  name: string | null
  /** Bare address, lowercased. */
  email: string | null
  /** Registrable-ish domain, lowercased (public suffix not fully resolved). */
  domain: string | null
}

/**
 * Parse a From header.
 *
 * Handles `Name <a@b.com>`, a bare `a@b.com`, and quoted display names
 * containing commas or angle brackets.
 */
export function parseSender(from: string | null | undefined): ParsedSender {
  if (!from) return { name: null, email: null, domain: null }

  const trimmed = from.trim()
  const angled = trimmed.match(/^(.*?)<([^>]+)>\s*$/)

  let name: string | null = null
  let email: string | null = null

  if (angled) {
    name = angled[1]!.trim().replace(/^"(.*)"$/, '$1').trim() || null
    email = angled[2]!.trim().toLowerCase()
  } else {
    email = trimmed.toLowerCase()
  }

  if (email && !email.includes('@')) return { name: name ?? trimmed, email: null, domain: null }

  const domain = email ? (email.split('@')[1] ?? null) : null
  return { name, email, domain: domain?.toLowerCase() ?? null }
}

/** True when `domain` is, or is a subdomain of, one of `list`. */
function domainMatches(domain: string | null, list: readonly string[]): boolean {
  if (!domain) return false
  return list.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`))
}

export function isAtsDomain(domain: string | null): boolean {
  return domainMatches(domain, ATS_DOMAINS)
}

export function isJobBoardDomain(domain: string | null): boolean {
  return domainMatches(domain, JOB_BOARD_DOMAINS)
}

/**
 * True when the sender's domain carries no information about which company the
 * mail concerns — so the matcher must look elsewhere for the employer.
 */
export function isIntermediaryDomain(domain: string | null): boolean {
  return isAtsDomain(domain) || isJobBoardDomain(domain)
}

/**
 * Extract the employer from an intermediary's display name.
 *
 * ATS platforms conventionally put the real company in the From display name:
 *   "TechCorp via Greenhouse"  → TechCorp
 *   "Careers at TechCorp"      → TechCorp
 *   "TechCorp Recruiting"      → TechCorp
 *   "TechCorp | Lever"         → TechCorp
 *
 * Returns null rather than guessing when no pattern applies — a wrong company
 * here is worse than no company, because the matcher would confidently attach
 * the mail to the wrong application.
 */
export function companyFromDisplayName(name: string | null | undefined): string | null {
  if (!name) return null

  let value = name.trim()
  if (!value) return null

  // Split on an explicit separator and keep the left side.
  const separator = value.match(/^(.*?)\s+(?:via|through|@|\||·|—|-)\s+.+$/i)
  if (separator?.[1]) value = separator[1]!.trim()

  // Strip leading "Careers at" / "Recruiting at" / "Jobs at".
  value = value.replace(/^(?:careers?|recruiting|recruitment|jobs?|hiring|talent)\s+(?:at|@)\s+/i, '')

  // Strip trailing role words that are not part of the company name.
  value = value.replace(
    /\s+(?:recruiting|recruitment|recruiter|talent(?:\s+team)?|careers?|hiring(?:\s+team)?|team|hr|people(?:\s+team)?|no[-\s]?reply)$/i,
    '',
  )

  value = value.replace(/^"(.*)"$/, '$1').trim()

  // A bare address or an obviously non-name leftover is not a company.
  if (!value || value.includes('@') || value.length < 2) return null
  if (/^(?:no[-\s]?reply|do[-\s]?not[-\s]?reply|notifications?|team|support|info|admin)$/i.test(value)) {
    return null
  }

  return value
}

/**
 * Best guess at the company, given a sender.
 *
 * For a direct corporate sender the domain is the better signal and is left to
 * the matcher; this only recovers the company when the domain cannot.
 */
export function companyFromSender(from: string | null | undefined): string | null {
  const { name, domain } = parseSender(from)
  if (!isIntermediaryDomain(domain)) return companyFromDisplayName(name)
  return companyFromDisplayName(name)
}
