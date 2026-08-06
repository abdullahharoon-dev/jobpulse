import { describe, expect, it } from 'vitest'

import { prefilter } from '@/lib/gmail/prefilter'
import {
  companyFromDisplayName,
  isAtsDomain,
  isIntermediaryDomain,
  isJobBoardDomain,
  parseSender,
} from '@/lib/gmail/sender'
import { EMAIL_FIXTURES } from '@/test/fixtures/emails'

describe('parseSender', () => {
  it('splits a display name from the address', () => {
    expect(parseSender('Dana Reyes <dana.reyes@techcorp.com>')).toEqual({
      name: 'Dana Reyes',
      email: 'dana.reyes@techcorp.com',
      domain: 'techcorp.com',
    })
  })

  it('handles a bare address', () => {
    expect(parseSender('careers@stark.example.com')).toEqual({
      name: null,
      email: 'careers@stark.example.com',
      domain: 'stark.example.com',
    })
  })

  it('unwraps a quoted display name containing a comma', () => {
    const parsed = parseSender('"TechCorp, Inc." <no-reply@greenhouse.io>')
    expect(parsed.name).toBe('TechCorp, Inc.')
    expect(parsed.domain).toBe('greenhouse.io')
  })

  it('lowercases the address and domain', () => {
    expect(parseSender('X <Careers@TechCorp.COM>').domain).toBe('techcorp.com')
  })

  it('returns nulls for empty input rather than throwing', () => {
    expect(parseSender(null)).toEqual({ name: null, email: null, domain: null })
    expect(parseSender('')).toEqual({ name: null, email: null, domain: null })
  })
})

describe('intermediary domain recognition', () => {
  it('recognises ATS domains and their subdomains', () => {
    expect(isAtsDomain('greenhouse.io')).toBe(true)
    expect(isAtsDomain('hire.lever.co')).toBe(true)
    expect(isAtsDomain('mail.greenhouse.io')).toBe(true)
    expect(isAtsDomain('techcorp.com')).toBe(false)
  })

  it('does not treat a lookalike domain as an ATS', () => {
    // Suffix matching must require a dot boundary, or notgreenhouse.io matches.
    expect(isAtsDomain('notgreenhouse.io')).toBe(false)
    expect(isAtsDomain('greenhouse.io.evil.com')).toBe(false)
  })

  it('recognises job boards separately from ATS platforms', () => {
    expect(isJobBoardDomain('linkedin.com')).toBe(true)
    expect(isAtsDomain('linkedin.com')).toBe(false)
    expect(isIntermediaryDomain('linkedin.com')).toBe(true)
  })
})

describe('companyFromDisplayName', () => {
  it('extracts the employer from ATS display-name conventions', () => {
    expect(companyFromDisplayName('TechCorp via Greenhouse')).toBe('TechCorp')
    expect(companyFromDisplayName('Northwind Systems via Lever')).toBe('Northwind Systems')
    expect(companyFromDisplayName('Careers at TechCorp')).toBe('TechCorp')
    expect(companyFromDisplayName('Jobs at Globex')).toBe('Globex')
    expect(companyFromDisplayName('TechCorp | Lever')).toBe('TechCorp')
  })

  it('strips trailing team words that are not part of the name', () => {
    expect(companyFromDisplayName('Stark Industries Talent Team')).toBe('Stark Industries')
    expect(companyFromDisplayName('Acme Hiring Team')).toBe('Acme')
    expect(companyFromDisplayName('Globex Recruiting')).toBe('Globex')
  })

  it('returns null rather than guessing on a non-company name', () => {
    // A wrong company is worse than none: the matcher would confidently attach
    // the mail to the wrong application.
    expect(companyFromDisplayName('no-reply')).toBeNull()
    expect(companyFromDisplayName('notifications')).toBeNull()
    expect(companyFromDisplayName('')).toBeNull()
    expect(companyFromDisplayName(null)).toBeNull()
    expect(companyFromDisplayName('a')).toBeNull()
  })

  it('does not return an email address as a company', () => {
    expect(companyFromDisplayName('no-reply@greenhouse.io')).toBeNull()
  })
})

describe('prefilter against the fixture corpus', () => {
  it.each(EMAIL_FIXTURES.map((f) => [f.id, f] as const))(
    'classifies %s correctly',
    (_id, fixture) => {
      const result = prefilter({
        from: fixture.from,
        subject: fixture.subject,
        snippet: fixture.snippet,
        headers: fixture.headers,
        labelIds: fixture.labelIds,
      })

      expect(result.pass, `${fixture.id}: ${fixture.note}\n  reason: ${result.reason}`).toBe(
        fixture.expectPrefilter,
      )
      expect(result.reason.length).toBeGreaterThan(0)
    },
  )

  it('loses no real application mail (zero false negatives)', () => {
    // The asymmetry that matters: a false positive costs a fraction of a cent at
    // Stage A, while a false negative means a rejection is never seen and the
    // application sits at "applied" forever.
    const realMail = EMAIL_FIXTURES.filter((f) => f.expectCategory !== 'IGNORE')
    for (const fixture of realMail) {
      const result = prefilter({
        from: fixture.from,
        subject: fixture.subject,
        snippet: fixture.snippet,
        headers: fixture.headers,
        labelIds: fixture.labelIds,
      })
      expect(result.pass, `dropped real mail: ${fixture.id}`).toBe(true)
    }
  })
})

describe('prefilter rules in isolation', () => {
  const base = { from: 'x@example.com', subject: '', snippet: '', headers: {} }

  it('passes ATS senders even with no keywords at all', () => {
    // "Update on your candidacy" from Greenhouse carries almost no vocabulary
    // but matters enormously.
    const result = prefilter({
      ...base,
      from: 'Something <no-reply@greenhouse.io>',
      subject: 'A note',
      snippet: '',
    })
    expect(result.pass).toBe(true)
    expect(result.signals.atsSender).toBe(true)
  })

  it('does not drop bulk ATS mail just because it has List-Unsubscribe', () => {
    const result = prefilter({
      ...base,
      from: 'TechCorp via Greenhouse <no-reply@greenhouse.io>',
      subject: 'Thank you for applying',
      headers: { 'List-Unsubscribe': '<mailto:u@greenhouse.io>' },
    })
    expect(result.pass).toBe(true)
  })

  it('requires BOTH a bulk header and marketing wording to drop on negative evidence', () => {
    // Marketing words alone must not drop mail…
    expect(
      prefilter({ ...base, subject: 'Our webinar on your application status' }).pass,
    ).toBe(true)

    // …and a bulk header alone must not either.
    expect(
      prefilter({
        ...base,
        subject: 'Your application to Globex',
        headers: { 'List-Unsubscribe': '<mailto:u@x.com>' },
      }).pass,
    ).toBe(true)
  })

  it('drops mail already in Spam regardless of keywords', () => {
    const result = prefilter({
      ...base,
      subject: 'Interview invitation for your application',
      labelIds: ['SPAM'],
    })
    expect(result.pass).toBe(false)
    expect(result.reason).toMatch(/spam/i)
  })

  it('reports the signals it saw, for debugging a wrong verdict', () => {
    const result = prefilter({
      ...base,
      subject: 'Thank you for applying to TechCorp',
      snippet: 'We received your application',
    })
    expect(result.signals.positivePhrases.length).toBeGreaterThan(0)
    expect(result.signals.positiveWords).toContain('application')
  })

  it('is case-insensitive', () => {
    expect(prefilter({ ...base, subject: 'THANK YOU FOR APPLYING' }).pass).toBe(true)
    expect(prefilter({ ...base, subject: 'ThAnK yOu FoR aPpLyInG' }).pass).toBe(true)
  })

  it('handles missing subject and snippet without throwing', () => {
    expect(() =>
      prefilter({ from: null, subject: null, snippet: null }),
    ).not.toThrow()
    expect(prefilter({ from: null, subject: null, snippet: null }).pass).toBe(false)
  })
})
