import { isAtsDomain, isIntermediaryDomain, parseSender } from '@/lib/gmail/sender'

/**
 * The free tier of the classification funnel.
 *
 * Runs on headers and Gmail's snippet only — no API call, no tokens, no cost.
 *
 * How much it drops depends entirely on the inbox. Measured on an actively
 * job-hunting mailbox it removed 50% of a 30-day window — lower than it sounds,
 * because half that mail genuinely *was* job mail. An ordinary inbox loses far
 * more. Quote the measurement, not a round number.
 *
 * Tuned deliberately for RECALL over precision. A false positive costs a
 * fraction of a cent at Stage A; a false negative means a rejection email is
 * never seen and the application sits at "applied" forever. When in doubt, pass.
 */

/**
 * Phrases that strongly indicate application mail. Matched case-insensitively
 * against subject + snippet.
 */
const POSITIVE_PHRASES = [
  // Confirmations
  'thank you for applying',
  'thanks for applying',
  'application received',
  'received your application',
  'your application to',
  'your application for',
  'we have received your',
  'application submitted',
  'application confirmation',
  // Progress / interviews
  'next steps',
  'schedule a call',
  'schedule an interview',
  'schedule some time',
  'your availability',
  'availability for',
  'phone screen',
  'technical screen',
  'screening call',
  'take-home',
  'take home',
  'coding challenge',
  'coding exercise',
  'assessment',
  'interview',
  'move forward',
  'moving forward',
  'invite you',
  'invitation to',
  // Rejections
  'unfortunately',
  'we regret',
  'not to proceed',
  'not be proceeding',
  'decided not to',
  'other candidates',
  'position has been filled',
  'role has been filled',
  'no longer under consideration',
  'update on your application',
  'update on your candidacy',
  'regarding your application',
  'status of your application',
  // Offers
  'pleased to offer',
  'offer letter',
  'job offer',
  'offer of employment',
  // Outreach
  'reaching out',
  'came across your',
  'your profile',
  'opportunity at',
  'role at',
  'open role',
  'open position',
]

/** Single words worth a weaker positive signal. */
const POSITIVE_WORDS = [
  'application',
  'applied',
  'candidacy',
  'candidate',
  'recruiter',
  'recruiting',
  'recruitment',
  'hiring',
  'interview',
  'résumé',
  'resume',
  'cv',
]

/**
 * Marketing vocabulary. Only ever used to *reinforce* the List-Unsubscribe
 * signal — never on its own, because plenty of legitimate ATS mail is bulk-sent
 * and would otherwise be dropped.
 */
const MARKETING_PHRASES = [
  'newsletter',
  'webinar',
  'unsubscribe',
  'sale ends',
  'discount',
  'free trial',
  'upgrade now',
  'limited time',
  'black friday',
  'sponsored',
  'this week in',
  'weekly digest',
  'daily digest',
  'top stories',
  'trending',
  'new courses',
  'jobs you may be interested in',
  'recommended jobs',
  'job alert',
  'new jobs matching',
  'jobs for you',
]

export type PrefilterInput = {
  from: string | null | undefined
  subject: string | null | undefined
  snippet: string | null | undefined
  /** Raw header names/values, used for List-Unsubscribe detection. */
  headers?: Record<string, string | undefined>
  /** Gmail label IDs, if available. */
  labelIds?: string[]
}

export type PrefilterResult = {
  pass: boolean
  /** Plain-language explanation, recorded on ProcessedMessage for debugging. */
  reason: string
  signals: {
    atsSender: boolean
    positivePhrases: string[]
    positiveWords: string[]
    marketingPhrases: string[]
    bulkHeader: boolean
  }
}

function headerPresent(headers: PrefilterInput['headers'], name: string): boolean {
  if (!headers) return false
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && value) return true
  }
  return false
}

function findAll(haystack: string, needles: readonly string[]): string[] {
  return needles.filter((needle) => haystack.includes(needle))
}

export function prefilter(input: PrefilterInput): PrefilterResult {
  const { domain } = parseSender(input.from)
  const haystack = `${input.subject ?? ''}\n${input.snippet ?? ''}`.toLowerCase()

  const atsSender = isIntermediaryDomain(domain)
  const positivePhrases = findAll(haystack, POSITIVE_PHRASES)
  const positiveWords = findAll(haystack, POSITIVE_WORDS)
  const marketingPhrases = findAll(haystack, MARKETING_PHRASES)
  const bulkHeader =
    headerPresent(input.headers, 'list-unsubscribe') ||
    headerPresent(input.headers, 'list-id') ||
    headerPresent(input.headers, 'precedence')

  const signals = { atsSender, positivePhrases, positiveWords, marketingPhrases, bulkHeader }

  /**
   * Only a positive *phrase* counts as strong evidence when weighing against
   * negative signals.
   *
   * Single words are too weak to carry that load: "hiring analytics" in a
   * software advert and "recruiters" in a newsletter would otherwise rescue
   * obvious marketing from being dropped. Phrases like "thank you for applying"
   * are specific enough to trust.
   */
  const hasStrongPositive = positivePhrases.length > 0

  // Gmail's own categorisation is a hint, not a verdict: real rejections
  // routinely land in Promotions or Updates, so only SPAM is treated as decisive.
  if (input.labelIds?.includes('SPAM')) {
    return { pass: false, reason: 'Message is in Spam', signals }
  }

  // A true ATS sender is the strongest cheap signal available, and earns an
  // unconditional pass: a bare "Update on your candidacy" from Greenhouse
  // carries almost no vocabulary but matters enormously.
  //
  // Job boards deliberately do NOT get this pass. LinkedIn and Indeed send
  // mostly digests, so an unconditional pass there would flood Stage A with
  // "12 new jobs for you" every morning.
  if (isAtsDomain(domain)) {
    return { pass: true, reason: `Sender ${domain} is an applicant tracking system`, signals }
  }

  const isJobAlert = marketingPhrases.some((phrase) =>
    [
      'job alert',
      'jobs you may be interested in',
      'recommended jobs',
      'new jobs matching',
      'jobs for you',
    ].includes(phrase),
  )

  // Job-alert digests: high volume, and never about an application you made.
  if (isJobAlert && !hasStrongPositive) {
    return { pass: false, reason: 'Job-alert digest, not mail about your own application', signals }
  }

  // Bulk mail with marketing vocabulary. The only rule that drops on negative
  // evidence, and it requires BOTH the header and the vocabulary so that
  // bulk-sent ATS and corporate mail survives.
  if (bulkHeader && marketingPhrases.length > 0 && !hasStrongPositive) {
    return {
      pass: false,
      reason: `Bulk mail with marketing wording and no application phrase ("${marketingPhrases[0]}")`,
      signals,
    }
  }

  if (positivePhrases.length > 0) {
    return { pass: true, reason: `Matched phrase "${positivePhrases[0]}"`, signals }
  }

  if (positiveWords.length > 0) {
    return { pass: true, reason: `Matched keyword "${positiveWords[0]}"`, signals }
  }

  return {
    pass: false,
    reason: 'No application-related signal in sender, subject or snippet',
    signals,
  }
}
