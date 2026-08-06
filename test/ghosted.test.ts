import { describe, expect, it } from 'vitest'

import type { ApplicationStatus } from '@/generated/prisma/enums'
import { daysSince, displayStatus, isGhosted } from '@/lib/ghosted'

const NOW = new Date('2026-08-06T12:00:00Z')

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000)
}

function app(status: ApplicationStatus, days: number) {
  return { status, lastActivityAt: daysAgo(days) }
}

describe('daysSince', () => {
  it('counts whole elapsed days', () => {
    expect(daysSince(daysAgo(0), NOW)).toBe(0)
    expect(daysSince(daysAgo(1), NOW)).toBe(1)
    expect(daysSince(daysAgo(45), NOW)).toBe(45)
  })

  it('floors partial days rather than rounding', () => {
    const twentyNineAndAHalf = new Date(NOW.getTime() - 29.5 * 86_400_000)
    expect(daysSince(twentyNineAndAHalf, NOW)).toBe(29)
  })

  it('clamps future timestamps to 0 instead of returning negative days', () => {
    // Clock skew between the app server and Postgres is real; a negative day
    // count would silently invert the ghosted comparison.
    expect(daysSince(new Date(NOW.getTime() + 86_400_000), NOW)).toBe(0)
  })
})

describe('isGhosted', () => {
  it('is false below the threshold', () => {
    expect(isGhosted(app('APPLIED', 0), NOW, 30)).toBe(false)
    expect(isGhosted(app('APPLIED', 29), NOW, 30)).toBe(false)
  })

  it('is true at and beyond the threshold', () => {
    expect(isGhosted(app('APPLIED', 30), NOW, 30)).toBe(true)
    expect(isGhosted(app('APPLIED', 31), NOW, 30)).toBe(true)
    expect(isGhosted(app('APPLIED', 365), NOW, 30)).toBe(true)
  })

  it('only ever applies to APPLIED', () => {
    // SAVED: never applied, so nobody owes a reply.
    // INTERVIEWING / OFFER: they already replied.
    // REJECTED: that is an answer, not silence.
    for (const status of ['SAVED', 'INTERVIEWING', 'OFFER', 'REJECTED'] as const) {
      expect(isGhosted(app(status, 400), NOW, 30), status).toBe(false)
    }
  })

  it('stops being true once activity arrives, with no un-ghosting code', () => {
    const stale = app('APPLIED', 60)
    expect(isGhosted(stale, NOW, 30)).toBe(true)

    // An email landing moves lastActivityAt. The rule simply stops holding —
    // this is the whole reason ghosted is calculated rather than stored.
    const revived = { ...stale, lastActivityAt: daysAgo(0) }
    expect(isGhosted(revived, NOW, 30)).toBe(false)
  })

  it('honours a custom threshold', () => {
    expect(isGhosted(app('APPLIED', 10), NOW, 7)).toBe(true)
    expect(isGhosted(app('APPLIED', 10), NOW, 14)).toBe(false)
  })
})

describe('displayStatus', () => {
  it('substitutes GHOSTED for a stale APPLIED row', () => {
    expect(displayStatus(app('APPLIED', 45), NOW, 30)).toBe('GHOSTED')
  })

  it('passes the stored status through otherwise', () => {
    expect(displayStatus(app('APPLIED', 5), NOW, 30)).toBe('APPLIED')
    expect(displayStatus(app('OFFER', 500), NOW, 30)).toBe('OFFER')
    expect(displayStatus(app('REJECTED', 500), NOW, 30)).toBe('REJECTED')
  })
})
