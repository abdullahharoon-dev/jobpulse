import { describe, expect, it } from 'vitest'

import type { ApplicationStatus, EmailCategory, StatusSource } from '@/generated/prisma/enums'
import {
  AUTO_APPLY_THRESHOLD,
  MANUAL_OVERRIDE_THRESHOLD,
  combineConfidence,
  decide,
  thresholdFor,
} from '@/lib/transitions'

const STATUSES: ApplicationStatus[] = [
  'SAVED',
  'APPLIED',
  'INTERVIEWING',
  'OFFER',
  'REJECTED',
]
const CATEGORIES: EmailCategory[] = [
  'CONFIRMATION',
  'INTERVIEW_INVITE',
  'REJECTION',
  'OFFER',
  'RECRUITER_OUTREACH',
  'IGNORE',
  'UNKNOWN',
]
const SOURCES: StatusSource[] = ['MANUAL', 'EMAIL']

function d(
  current: ApplicationStatus,
  category: EmailCategory,
  confidence: number,
  statusSource: StatusSource = 'EMAIL',
  isBackfill = false,
) {
  return decide({ current, category, confidence, statusSource, isBackfill })
}

describe('exhaustive coverage', () => {
  it('returns a valid decision for every combination', () => {
    const bands = [0, 0.4, 0.56, 0.84, 0.86, 0.91, 0.93, 1]
    let combinations = 0

    for (const current of STATUSES) {
      for (const category of CATEGORIES) {
        for (const source of SOURCES) {
          for (const confidence of bands) {
            for (const isBackfill of [false, true]) {
              const result = d(current, category, confidence, source, isBackfill)
              combinations += 1

              expect(['APPLY', 'REVIEW', 'LOG_ONLY', 'IGNORE']).toContain(result.action)
              expect(result.reason.length).toBeGreaterThan(0)

              // An APPLY must name a destination; anything else must not.
              if (result.action === 'APPLY') {
                expect(result.nextStatus).not.toBeNull()
              } else {
                expect(result.nextStatus).toBeNull()
              }
            }
          }
        }
      }
    }

    // 5 statuses x 7 categories x 2 sources x 8 bands x 2 backfill
    expect(combinations).toBe(1120)
  })

  it('never moves backward along the spine, whoever set the status', () => {
    const rank = { SAVED: 0, APPLIED: 1, INTERVIEWING: 2, OFFER: 3 } as const

    for (const current of ['APPLIED', 'INTERVIEWING', 'OFFER'] as const) {
      for (const category of CATEGORIES) {
        for (const source of SOURCES) {
          const result = d(current, category, 1, source)
          if (result.action !== 'APPLY' || result.nextStatus === 'REJECTED') continue
          expect(rank[result.nextStatus as keyof typeof rank]).toBeGreaterThan(rank[current])
        }
      }
    }
  })

  it('never auto-applies below the applicable threshold', () => {
    for (const current of STATUSES) {
      for (const category of CATEGORIES) {
        for (const source of SOURCES) {
          const threshold = thresholdFor(source)
          const result = d(current, category, threshold - 0.01, source)
          expect(result.action).not.toBe('APPLY')
        }
      }
    }
  })
})

describe('backfill (decision 7)', () => {
  it('routes everything to review, at any confidence', () => {
    for (const current of STATUSES) {
      for (const category of CATEGORIES) {
        if (category === 'IGNORE') continue
        const result = d(current, category, 1, 'EMAIL', true)
        expect(result.action, `${current}/${category}`).toBe('REVIEW')
      }
    }
  })

  it('still discards IGNORE rather than queueing junk for the user', () => {
    // The import screen is the app's first impression — filling it with
    // newsletters would defeat the point.
    expect(d('APPLIED', 'IGNORE', 1, 'EMAIL', true).action).toBe('IGNORE')
  })
})

describe('rejection rules', () => {
  it('applies a confident rejection from any non-terminal, non-offer state', () => {
    for (const current of ['SAVED', 'APPLIED', 'INTERVIEWING'] as const) {
      const result = d(current, 'REJECTION', 0.9)
      expect(result.action, current).toBe('APPLY')
      expect(result.nextStatus).toBe('REJECTED')
    }
  })

  it('NEVER auto-applies a rejection over an offer, even at confidence 1.0', () => {
    // Decision 5. The most destructive act available, on the row that matters
    // most — a fuzzy company match must not be able to do this silently.
    for (const source of SOURCES) {
      const result = d('OFFER', 'REJECTION', 1, source)
      expect(result.action).toBe('REVIEW')
      expect(result.nextStatus).toBeNull()
      expect(result.reason).toMatch(/offer/i)
    }
  })

  it('treats REJECTED as terminal — nothing auto-applies over it', () => {
    for (const category of CATEGORIES) {
      if (category === 'IGNORE') continue
      const result = d('REJECTED', category, 1)
      expect(result.action, category).not.toBe('APPLY')
    }
  })

  it('sends a low-confidence rejection to review rather than applying it', () => {
    expect(d('APPLIED', 'REJECTION', 0.6).action).toBe('REVIEW')
  })
})

describe('forward moves', () => {
  it('advances on a confident interview invite', () => {
    const result = d('APPLIED', 'INTERVIEW_INVITE', 0.9)
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('INTERVIEWING')
  })

  it('advances SAVED straight to OFFER if that is what arrived', () => {
    // Unusual but legitimate — and skipping intermediate states is still forward.
    const result = d('SAVED', 'OFFER', 0.95)
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('OFFER')
  })

  it('logs rather than applies when already at that stage', () => {
    const result = d('INTERVIEWING', 'INTERVIEW_INVITE', 1)
    expect(result.action).toBe('LOG_ONLY')
    expect(result.reason).toMatch(/already/i)
  })

  it('logs rather than applies when the email is behind the current stage', () => {
    // A confirmation arriving while you are already interviewing: visible, so
    // the user can see it was read, but it changes nothing.
    const result = d('INTERVIEWING', 'CONFIRMATION', 1)
    expect(result.action).toBe('LOG_ONLY')
    expect(result.nextStatus).toBeNull()
  })
})

describe('manual override raises the bar (not freezes the row)', () => {
  it('uses 0.92 for MANUAL and 0.85 for EMAIL', () => {
    expect(thresholdFor('MANUAL')).toBe(MANUAL_OVERRIDE_THRESHOLD)
    expect(thresholdFor('EMAIL')).toBe(AUTO_APPLY_THRESHOLD)
    expect(MANUAL_OVERRIDE_THRESHOLD).toBeGreaterThan(AUTO_APPLY_THRESHOLD)
  })

  it('applies at 0.88 on an EMAIL-set status but asks on a MANUAL one', () => {
    // The band between the two thresholds is the whole point of the rule.
    expect(d('APPLIED', 'INTERVIEW_INVITE', 0.88, 'EMAIL').action).toBe('APPLY')
    expect(d('APPLIED', 'INTERVIEW_INVITE', 0.88, 'MANUAL').action).toBe('REVIEW')
  })

  it('still advances a manually-set row when confidence clears 0.92', () => {
    // The rule must not freeze the record — a manual edit is not a permanent veto.
    const result = d('APPLIED', 'INTERVIEW_INVITE', 0.95, 'MANUAL')
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('INTERVIEWING')
  })

  it('still applies a confident rejection to a manually-set row', () => {
    const result = d('INTERVIEWING', 'REJECTION', 0.95, 'MANUAL')
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('REJECTED')
  })
})

describe('threshold boundaries', () => {
  it('treats the threshold itself as sufficient (>=, not >)', () => {
    expect(d('APPLIED', 'INTERVIEW_INVITE', AUTO_APPLY_THRESHOLD, 'EMAIL').action).toBe('APPLY')
    expect(d('APPLIED', 'INTERVIEW_INVITE', MANUAL_OVERRIDE_THRESHOLD, 'MANUAL').action).toBe(
      'APPLY',
    )
  })

  it('rejects one increment below', () => {
    expect(d('APPLIED', 'INTERVIEW_INVITE', AUTO_APPLY_THRESHOLD - 0.001, 'EMAIL').action).toBe(
      'REVIEW',
    )
    expect(
      d('APPLIED', 'INTERVIEW_INVITE', MANUAL_OVERRIDE_THRESHOLD - 0.001, 'MANUAL').action,
    ).toBe('REVIEW')
  })

  it('reports the threshold it measured against', () => {
    expect(d('APPLIED', 'INTERVIEW_INVITE', 0.5, 'MANUAL').threshold).toBe(
      MANUAL_OVERRIDE_THRESHOLD,
    )
    expect(d('APPLIED', 'INTERVIEW_INVITE', 0.5, 'EMAIL').threshold).toBe(AUTO_APPLY_THRESHOLD)
  })
})

describe('non-status categories', () => {
  it('logs recruiter outreach without changing anything', () => {
    for (const current of STATUSES) {
      if (current === 'REJECTED') continue
      const result = d(current, 'RECRUITER_OUTREACH', 1)
      expect(result.action, current).toBe('LOG_ONLY')
      expect(result.nextStatus).toBeNull()
      expect(result.proposedStatus).toBeNull()
    }
  })

  it('discards IGNORE entirely — not even a timeline entry', () => {
    for (const current of STATUSES) {
      expect(d(current, 'IGNORE', 1).action, current).toBe('IGNORE')
    }
  })

  it('sends UNKNOWN to review', () => {
    expect(d('APPLIED', 'UNKNOWN', 1).action).toBe('REVIEW')
  })
})

describe('combineConfidence', () => {
  it('takes the lower of the two, not the average', () => {
    // A perfect company match on a badly-extracted name is still wrong;
    // averaging (0.6) would clear the 0.85 bar and apply it.
    expect(combineConfidence(1, 0.2)).toBe(0.2)
    expect(combineConfidence(0.2, 1)).toBe(0.2)
  })

  it('is symmetric and idempotent on equal inputs', () => {
    expect(combineConfidence(0.7, 0.9)).toBe(combineConfidence(0.9, 0.7))
    expect(combineConfidence(0.8, 0.8)).toBe(0.8)
  })

  it('means one weak signal alone cannot trigger an auto-apply', () => {
    const combined = combineConfidence(0.99, 0.5)
    expect(d('APPLIED', 'INTERVIEW_INVITE', combined).action).toBe('REVIEW')
  })
})

describe('human confirmation from the review queue', () => {
  const confirmed = (
    current: ApplicationStatus,
    category: EmailCategory,
    confidence = 0.1,
    statusSource: StatusSource = 'MANUAL',
  ) => decide({ current, category, confidence, statusSource, humanConfirmed: true })

  it('drops the confidence gate entirely', () => {
    // A person looked at the email and said yes. Confidence was the machine's
    // proxy for that judgement and is now redundant.
    const result = confirmed('APPLIED', 'INTERVIEW_INVITE', 0.01)
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('INTERVIEWING')
  })

  it('drops the backfill hold', () => {
    const result = decide({
      current: 'APPLIED',
      category: 'INTERVIEW_INVITE',
      confidence: 0.1,
      statusSource: 'EMAIL',
      isBackfill: true,
      humanConfirmed: true,
    })
    expect(result.action).toBe('APPLY')
  })

  it('drops the rejection-over-offer escalation', () => {
    // The escalation protects against an unattended fuzzy match, not against the
    // user's own explicit decision.
    const auto = decide({
      current: 'OFFER',
      category: 'REJECTION',
      confidence: 1,
      statusSource: 'EMAIL',
    })
    expect(auto.action).toBe('REVIEW')

    const byHand = confirmed('OFFER', 'REJECTION', 1)
    expect(byHand.action).toBe('APPLY')
    expect(byHand.nextStatus).toBe('REJECTED')
  })

  it('lets a person reopen a rejected application', () => {
    const result = confirmed('REJECTED', 'INTERVIEW_INVITE', 0.5)
    expect(result.action).toBe('APPLY')
    expect(result.nextStatus).toBe('INTERVIEWING')
  })

  it('KEEPS the rank rule — confirmation is not permission to corrupt data', () => {
    // This gate is about integrity, not trust: a confirmed confirmation email
    // still must not drag INTERVIEWING back to APPLIED.
    const result = confirmed('INTERVIEWING', 'CONFIRMATION', 1)
    expect(result.action).toBe('LOG_ONLY')
    expect(result.nextStatus).toBeNull()
  })

  it('still cannot apply an UNKNOWN, which names no target status', () => {
    expect(confirmed('APPLIED', 'UNKNOWN', 1).action).toBe('REVIEW')
  })

  it('still changes nothing for recruiter outreach', () => {
    expect(confirmed('APPLIED', 'RECRUITER_OUTREACH', 1).action).toBe('LOG_ONLY')
  })
})

describe('retried messages are held back like a backfill', () => {
  it('never auto-applies, whatever the confidence', () => {
    // lib/sync.ts passes isBackfill=true for any message being retried. Without
    // it, a message that failed during the backfill would be reattempted AFTER
    // backfillCompletedAt was set, slip into normal incremental handling, and
    // auto-create the rows decision 7 exists to prevent.
    for (const category of CATEGORIES) {
      if (category === 'IGNORE') continue
      const result = decide({
        current: 'APPLIED',
        statusSource: 'EMAIL',
        category,
        confidence: 1,
        isBackfill: true,
      })
      expect(result.action, category).toBe('REVIEW')
      expect(result.nextStatus).toBeNull()
    }
  })
})
