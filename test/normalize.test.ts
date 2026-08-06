import { describe, expect, it } from 'vitest'

import {
  normalizeCompany,
  normalizeCompanyCompact,
  normalizeTitle,
  tokenSimilarity,
} from '@/lib/normalize'

describe('normalizeCompany', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeCompany('  TechCorp   Systems ')).toBe('techcorp systems')
  })

  it('treats legal suffix variants as the same company', () => {
    const expected = 'techcorp'
    for (const variant of [
      'TechCorp',
      'TechCorp Inc',
      'TechCorp, Inc.',
      'TechCorp Incorporated',
      'TechCorp LLC',
      'TechCorp L.L.C.',
      'TechCorp Ltd',
      'TechCorp Ltd.',
      'TechCorp Limited',
      'TechCorp GmbH',
      'TechCorp Pvt Ltd',
      'TechCorp Private Limited',
      'TechCorp Corp.',
      'TechCorp Corporation',
      'TechCorp Co',
      'TechCorp Company',
      'TechCorp PLC',
      'TechCorp Pty Ltd',
    ]) {
      expect(normalizeCompany(variant), variant).toBe(expected)
    }
  })

  it('only strips suffixes at the end, as whole tokens', () => {
    // "Cisco" ends in the letters "co" but has no token boundary before them.
    expect(normalizeCompany('Cisco')).toBe('cisco')
    // A suffix word in the middle is part of the name.
    expect(normalizeCompany('Inc Magazine')).toBe('inc magazine')
  })

  it('deletes periods and apostrophes rather than splitting on them', () => {
    expect(normalizeCompany("O'Reilly Media")).toBe('oreilly media')
    expect(normalizeCompany('Booking.com')).toBe('bookingcom')
  })

  it('strips accents so unicode variants unify', () => {
    expect(normalizeCompany('Björn Software AB')).toBe('bjorn software')
    expect(normalizeCompany('Nestlé')).toBe(normalizeCompany('Nestle'))
  })

  it('handles ampersands and slashes as separators', () => {
    expect(normalizeCompany('Johnson & Johnson')).toBe('johnson johnson')
    expect(normalizeCompany('Design/Build Co')).toBe('design build')
  })

  it('never strips down to empty, even when every token is a suffix word', () => {
    // An empty normalised value would match every row under trigram
    // similarity, which is the worst available failure mode. The stripper
    // always leaves at least one token standing.
    expect(normalizeCompany('Limited')).toBe('limited')
    expect(normalizeCompany('Holdings Group')).toBe('holdings')
    expect(normalizeCompany('Inc Ltd Co')).toBe('inc')

    for (const name of ['Limited', 'Holdings Group', 'Inc Ltd Co', 'Pvt Ltd']) {
      expect(normalizeCompany(name), name).not.toBe('')
      // …and the result is stable, so a stored value and a freshly extracted
      // one converge rather than drifting apart.
      expect(normalizeCompany(normalizeCompany(name)), name).toBe(normalizeCompany(name))
    }
  })

  it('returns empty only for input with no alphanumeric content', () => {
    expect(normalizeCompany('')).toBe('')
    expect(normalizeCompany(null)).toBe('')
    expect(normalizeCompany(undefined)).toBe('')
    expect(normalizeCompany('---')).toBe('')
  })

  it('is idempotent', () => {
    const once = normalizeCompany('TechCorp, Inc.')
    expect(normalizeCompany(once)).toBe(once)
  })
})

describe('normalizeTitle', () => {
  it('normalises casing and punctuation', () => {
    expect(normalizeTitle('Senior Frontend Engineer')).toBe('senior frontend engineer')
    expect(normalizeTitle('Front-End Developer (React)')).toBe('front end developer react')
  })

  it('keeps seniority words, which are matcher signal rather than noise', () => {
    expect(normalizeTitle('Senior Engineer')).not.toBe(normalizeTitle('Engineer'))
  })

  it('does not strip legal suffixes', () => {
    expect(normalizeTitle('Head of Inc Relations')).toBe('head of inc relations')
  })
})

describe('tokenSimilarity', () => {
  it('scores identical strings 1', () => {
    expect(tokenSimilarity('Frontend Engineer', 'frontend engineer')).toBe(1)
  })

  it('scores disjoint strings 0', () => {
    expect(tokenSimilarity('Frontend Engineer', 'Account Manager')).toBe(0)
  })

  it('scores partial overlap between 0 and 1', () => {
    const score = tokenSimilarity('Senior Frontend Engineer', 'Frontend Engineer')
    expect(score).toBeGreaterThan(0)
    expect(score).toBeLessThan(1)
  })

  it('ranks the closer title higher, which is what the tiebreak relies on', () => {
    const target = 'Senior Frontend Engineer'
    const close = tokenSimilarity(target, 'Frontend Engineer')
    const far = tokenSimilarity(target, 'Senior Backend Developer')
    expect(close).toBeGreaterThan(far)
  })

  it('returns 0 when either side is empty', () => {
    expect(tokenSimilarity('', 'Engineer')).toBe(0)
    expect(tokenSimilarity('Engineer', '')).toBe(0)
  })

  it('is symmetric', () => {
    const a = 'Senior Frontend Engineer'
    const b = 'Frontend Engineer II'
    expect(tokenSimilarity(a, b)).toBe(tokenSimilarity(b, a))
  })
})

describe('normalizeCompanyCompact', () => {
  it('keeps legal suffixes and drops all separators', () => {
    expect(normalizeCompanyCompact('Tech Corp')).toBe('techcorp')
    expect(normalizeCompanyCompact('TechCorp')).toBe('techcorp')
    expect(normalizeCompanyCompact('TechCorp, Inc.')).toBe('techcorpinc')
    expect(normalizeCompanyCompact('Globex Corporation')).toBe('globexcorporation')
  })

  it('is what makes a spaced suffix match a fused one', () => {
    // The pair that motivated this second form: suffix stripping turns
    // "Tech Corp" into "tech", which no longer matches "techcorp".
    expect(normalizeCompany('Tech Corp')).toBe('tech')
    expect(normalizeCompany('TechCorp')).toBe('techcorp')
    expect(normalizeCompanyCompact('Tech Corp')).toBe(normalizeCompanyCompact('TechCorp'))
  })

  it('strips accents like the other form', () => {
    expect(normalizeCompanyCompact('Björn Software AB')).toBe('bjornsoftwareab')
  })

  it('returns empty only for input with no alphanumerics', () => {
    expect(normalizeCompanyCompact('---')).toBe('')
    expect(normalizeCompanyCompact(null)).toBe('')
  })

  it('is idempotent', () => {
    const once = normalizeCompanyCompact('TechCorp, Inc.')
    expect(normalizeCompanyCompact(once)).toBe(once)
  })
})
