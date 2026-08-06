import type { ApplicationStatus } from '@/generated/prisma/enums'

/**
 * "Ghosted" means you applied and the company never replied — not a rejection,
 * not a yes, just silence.
 *
 * It is calculated here rather than stored as a status, because ghosting is the
 * *absence* of events. Nothing in the Gmail pipeline could ever set it (no
 * company emails to say they're ignoring you), so as a stored value it would
 * need a nightly cron to set it and matching logic to un-set it when a reply
 * finally arrives six weeks later. As a calculation it needs neither: when an
 * email lands, `lastActivityAt` moves and the row stops being ghosted because
 * the rule simply stops being true.
 */
export const GHOSTED_AFTER_DAYS = Number(process.env.GHOSTED_AFTER_DAYS ?? 30)

const MS_PER_DAY = 86_400_000

export type GhostableApplication = {
  status: ApplicationStatus
  lastActivityAt: Date
}

/** Whole days elapsed since `since`. Negative clock skew clamps to 0. */
export function daysSince(since: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / MS_PER_DAY))
}

/**
 * Only APPLIED can be ghosted.
 *
 * SAVED means you never applied, so there is nobody to hear from. INTERVIEWING
 * and OFFER mean they already replied. REJECTED is an answer. Silence is only
 * meaningful in the one state where you are actually waiting.
 */
export function isGhosted(
  application: GhostableApplication,
  now: Date = new Date(),
  thresholdDays: number = GHOSTED_AFTER_DAYS,
): boolean {
  if (application.status !== 'APPLIED') return false
  return daysSince(application.lastActivityAt, now) >= thresholdDays
}

/**
 * The status to *display*, which is not always the status stored. Keeps the
 * calculated state out of every call site's conditional.
 */
export type DisplayStatus = ApplicationStatus | 'GHOSTED'

export function displayStatus(
  application: GhostableApplication,
  now: Date = new Date(),
  thresholdDays: number = GHOSTED_AFTER_DAYS,
): DisplayStatus {
  return isGhosted(application, now, thresholdDays) ? 'GHOSTED' : application.status
}
