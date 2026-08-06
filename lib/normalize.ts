/**
 * Company/title normalisation.
 *
 * This module is the single normalisation path in the app: the application
 * writer calls it before saving `companyNormalized`, and the matcher calls it
 * on names extracted from email. Sharing one function is the point — if the two
 * sides normalised differently, every stored value would silently stop matching
 * and nothing would fail loudly enough to notice.
 */

/**
 * Legal-entity suffixes stripped from the end of a company name, so that
 * "TechCorp, Inc." and "TechCorp" compare equal.
 *
 * Stripped only from the *end*, and only as whole tokens — "Cisco" keeps its
 * "co" because there is no token boundary before it.
 */
const LEGAL_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'llp',
  'lp',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'company',
  'gmbh',
  'ag',
  'sa',
  'nv',
  'bv',
  'plc',
  'pvt',
  'private',
  'oy',
  'oyj',
  'ab',
  'as',
  'asa',
  'aps',
  'srl',
  'spa',
  'sas',
  'sarl',
  'pty',
  'kk',
  'kg',
  'ohg',
  'ug',
  'holdings',
  'group',
])

/** Strip accents so "Björn" and "Bjorn" compare equal. */
function stripDiacritics(input: string): string {
  return input.normalize('NFKD').replace(/\p{M}/gu, '')
}

/**
 * Lowercase, de-accent, and reduce to space-separated alphanumeric tokens.
 *
 * Periods and apostrophes are deleted rather than replaced with a space, so
 * "L.L.C." collapses to "llc" and "O'Reilly" to "oreilly" instead of splitting
 * into fragments.
 */
function toTokens(input: string): string[] {
  return stripDiacritics(input)
    .toLowerCase()
    .replace(/[.'’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * Normalise a company name for comparison.
 *
 * Returns '' only for input with no alphanumeric content at all. A name made up
 * *entirely* of suffix words ("Limited") keeps its tokens rather than
 * normalising to the empty string — an empty value would match everything under
 * trigram similarity, which is the worst possible failure here.
 */
export function normalizeCompany(input: string | null | undefined): string {
  if (!input) return ''

  const tokens = toTokens(input)
  if (tokens.length === 0) return ''

  const trimmed = [...tokens]
  while (trimmed.length > 1 && LEGAL_SUFFIXES.has(trimmed[trimmed.length - 1]!)) {
    trimmed.pop()
  }

  // Every token was a suffix — keep the original rather than yield ''.
  if (trimmed.length === 0) return tokens.join(' ')

  return trimmed.join(' ')
}

/**
 * Suffix-preserving, whitespace-free form of a company name.
 *
 * This exists because suffix stripping alone cannot unify both of these pairs:
 *
 *   "Globex Corporation" ≈ "Globex"   — needs the suffix STRIPPED
 *   "Tech Corp"          ≈ "TechCorp" — needs the suffix KEPT
 *
 * The first works because "Corporation" is a separate token to remove. The
 * second breaks under the same rule: "Tech Corp" loses "corp" and becomes
 * "tech", while "TechCorp" is one fused token and stays "techcorp" — so the two
 * spellings of the same company stop matching.
 *
 * Collapsing to alphanumerics without stripping suffixes makes the fused and
 * spaced spellings identical ("techcorp"), so the matcher compares BOTH forms
 * and a hit on either is a match. Verified by test rather than assumed.
 */
export function normalizeCompanyCompact(input: string | null | undefined): string {
  if (!input) return ''
  return stripDiacritics(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/**
 * Normalise a job title for comparison. No suffix stripping — titles have no
 * legal-entity noise, and seniority words ("Senior", "II") are meaningful
 * signal for the matcher's tiebreak rather than noise to discard.
 */
export function normalizeTitle(input: string | null | undefined): string {
  if (!input) return ''
  return toTokens(input).join(' ')
}

/**
 * Token-overlap similarity in [0, 1] (Jaccard index).
 *
 * Used for the matcher's job-title tiebreak. Deliberately not trigram
 * similarity: titles differ by whole words ("Senior Frontend Engineer" vs
 * "Frontend Engineer"), where token overlap is both more meaningful and cheaper
 * than a database round-trip.
 */
export function tokenSimilarity(a: string, b: string): number {
  const left = new Set(toTokens(a))
  const right = new Set(toTokens(b))
  if (left.size === 0 || right.size === 0) return 0

  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1

  return shared / (left.size + right.size - shared)
}
