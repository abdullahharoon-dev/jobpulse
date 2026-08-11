import type { ApplicationStatus } from '@/generated/prisma/enums'
import { displayStatus, type DisplayStatus, type GhostableApplication } from '@/lib/ghosted'

/**
 * Pure presentation helpers for applications — labels, ordering, formatters.
 *
 * Deliberately separate from lib/applications.ts, which holds the queries.
 *
 * The two used to live together, and it broke the build: a client component
 * needed one label constant, which pulled in the query module, which pulled in
 * lib/db.ts, which dragged the `pg` driver into the browser bundle. Nothing about
 * a status label needs a database, so the layers are split and this file imports
 * no server-only code.
 */

/**
 * Rank along the progress spine.
 *
 * REJECTED is deliberately absent: it is terminal and off to the side, not a
 * higher rung. lib/transitions.ts depends on that distinction.
 */
export const STATUS_RANK: Record<Exclude<ApplicationStatus, 'REJECTED'>, number> = {
  SAVED: 0,
  APPLIED: 1,
  INTERVIEWING: 2,
  OFFER: 3,
}

export const STATUS_LABELS: Record<DisplayStatus, string> = {
  SAVED: 'Saved',
  APPLIED: 'Applied',
  INTERVIEWING: 'Interviewing',
  OFFER: 'Offer',
  REJECTED: 'Rejected',
  GHOSTED: 'Ghosted',
}

/** Display order for grouping and filters — Ghosted sits after Applied. */
export const STATUS_ORDER: DisplayStatus[] = [
  'SAVED',
  'APPLIED',
  'GHOSTED',
  'INTERVIEWING',
  'OFFER',
  'REJECTED',
]

export const LOCATION_LABELS = {
  REMOTE: 'Remote',
  HYBRID: 'Hybrid',
  ONSITE: 'On-site',
} as const

export type ApplicationListItem = {
  id: string
  company: string
  title: string
  url: string | null
  status: ApplicationStatus
  statusSource: 'MANUAL' | 'EMAIL'
  appliedAt: Date | null
  lastActivityAt: Date
  locationType: 'REMOTE' | 'HYBRID' | 'ONSITE' | null
  cvVersion: string | null
  display: DisplayStatus
}

export function countByDisplayStatus(
  applications: Array<{ display: DisplayStatus }>,
): Record<DisplayStatus, number> {
  const counts = {
    SAVED: 0,
    APPLIED: 0,
    INTERVIEWING: 0,
    OFFER: 0,
    REJECTED: 0,
    GHOSTED: 0,
  } satisfies Record<DisplayStatus, number>

  for (const application of applications) counts[application.display] += 1
  return counts
}

/** Attach the calculated display status to a row. */
export function withDisplayStatus<T extends GhostableApplication>(
  row: T,
): T & { display: DisplayStatus } {
  return { ...row, display: displayStatus(row) }
}

/**
 * Two-letter avatar for a company, so the list has an anchor for the eye to land
 * on while scanning. Takes the initials of the first two words, or the first two
 * letters of a single-word name.
 */
export function companyInitials(company: string): string {
  const words = company
    .split(/[\s\-–—/&,.]+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean)

  if (words.length === 0) return '??'
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return (words[0]![0]! + words[1]![0]!).toUpperCase()
}

/**
 * Which side is responsible for the status shown.
 *
 * GHOSTED is neither manual nor from an email — nothing set it, it is derived
 * from silence — so it gets its own label rather than being misreported as
 * whatever last touched the row.
 */
export function statusOrigin(row: {
  display: DisplayStatus
  statusSource: 'MANUAL' | 'EMAIL'
}): 'manual' | 'email' | 'calculated' {
  if (row.display === 'GHOSTED') return 'calculated'
  return row.statusSource === 'MANUAL' ? 'manual' : 'email'
}

export function formatSalary(
  min: number | null,
  max: number | null,
  currency: string | null,
): string | null {
  if (min === null && max === null) return null
  const symbol = currency === 'USD' ? '$' : currency ? `${currency} ` : ''
  const fmt = (value: number) => `${symbol}${value.toLocaleString('en-US')}`

  if (min !== null && max !== null) return min === max ? fmt(min) : `${fmt(min)} – ${fmt(max)}`
  return fmt((min ?? max)!)
}

/** "3 days ago" / "today" — small enough not to justify a date library. */
export function relativeDays(date: Date, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  const months = Math.floor(days / 30)
  if (months === 1) return 'a month ago'
  if (months < 12) return `${months} months ago`
  return `${Math.floor(months / 12)}y ago`
}
