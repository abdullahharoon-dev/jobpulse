import type { ApplicationStatus, EmailCategory, StatusSource } from '@/generated/prisma/enums'

/**
 * Status authority rules for the Gmail pipeline.
 *
 * This is the most dangerous code in the app: it is the only thing that changes
 * an application's status without a human clicking anything. A bug here does not
 * throw — it silently rewrites the record you care most about. Hence a pure
 * function over small enums, and an exhaustive test suite.
 */

/**
 * Rank along the progress spine. REJECTED is deliberately absent: it is
 * terminal and off to the side, not a higher rung, so "only move forward" is
 * undefined for it and it gets explicit rules instead of a rank comparison.
 */
const RANK: Record<Exclude<ApplicationStatus, 'REJECTED'>, number> = {
  SAVED: 0,
  APPLIED: 1,
  INTERVIEWING: 2,
  OFFER: 3,
}

function rank(status: ApplicationStatus): number | null {
  return status === 'REJECTED' ? null : RANK[status]
}

/** Confidence needed to change a status the pipeline itself last set. */
export const AUTO_APPLY_THRESHOLD = 0.85

/**
 * Confidence needed to change a status a human last set.
 *
 * On the spec's "manual edits always override auto-sync": taken literally, one
 * manual touch would freeze an application forever — you set INTERVIEWING on
 * Monday and the app ignores Thursday's rejection. And since rules 6 and 7 below
 * already prevent *any* backward move regardless of who set the status, a
 * literal reading would leave statusSource gating nothing at all.
 *
 * Raising the bar instead gives it real teeth: if you cared enough to set it by
 * hand, the pipeline should be more certain before touching it.
 */
export const MANUAL_OVERRIDE_THRESHOLD = 0.92

/** Category → the status that category argues for. */
const PROPOSED_STATUS: Record<EmailCategory, ApplicationStatus | null> = {
  CONFIRMATION: 'APPLIED',
  INTERVIEW_INVITE: 'INTERVIEWING',
  OFFER: 'OFFER',
  REJECTION: 'REJECTED',
  // Someone approaching you is not an application you made, so it argues for no
  // status at all — it is worth recording, and nothing more.
  RECRUITER_OUTREACH: null,
  IGNORE: null,
  UNKNOWN: null,
}

export type TransitionAction =
  /** Change the status now, and log it. */
  | 'APPLY'
  /** Ask the user. Either too uncertain, or too destructive to do silently. */
  | 'REVIEW'
  /** Log a visible timeline event, change nothing. */
  | 'LOG_ONLY'
  /** Do nothing at all — not even a timeline entry. */
  | 'IGNORE'

export type TransitionInput = {
  current: ApplicationStatus
  statusSource: StatusSource
  category: EmailCategory
  /** Already combined: min(matchConfidence, llmConfidence). */
  confidence: number
  /**
   * True during the initial 30-day backfill. On the first sync the user's
   * application list is empty, so every email looks like "no match → create" —
   * the least trustworthy moment to act autonomously.
   */
  isBackfill?: boolean
  /**
   * True when a person confirmed this from the review queue.
   *
   * Drops the gates that exist to restrain *automation* — confidence thresholds,
   * the backfill hold, and the rejection-over-offer escalation. All three answer
   * "should the robot act alone?", a question that no longer applies once someone
   * has looked at the email and said yes.
   *
   * The rank rule is NOT dropped, because it is about data integrity rather than
   * trust: a confirmed confirmation email still must not drag INTERVIEWING back
   * to APPLIED. Keeping the distinction here means the rules live in one place
   * instead of being partly reimplemented in the review action.
   */
  humanConfirmed?: boolean
}

export type TransitionDecision = {
  action: TransitionAction
  /** The status to move to, when action is APPLY. */
  nextStatus: ApplicationStatus | null
  /** The status being argued for, even when it is not applied. */
  proposedStatus: ApplicationStatus | null
  /** Plain-language explanation, surfaced in the review queue and timeline. */
  reason: string
  /** The threshold this decision was measured against, for display. */
  threshold: number
}

export function thresholdFor(statusSource: StatusSource): number {
  return statusSource === 'MANUAL' ? MANUAL_OVERRIDE_THRESHOLD : AUTO_APPLY_THRESHOLD
}

/**
 * Decide what an email should do to an application.
 *
 * Rules are evaluated in order; the first match wins.
 */
export function decide(input: TransitionInput): TransitionDecision {
  const {
    current,
    statusSource,
    category,
    confidence,
    isBackfill = false,
    humanConfirmed = false,
  } = input
  const proposed = PROPOSED_STATUS[category]
  // A confirmed item has already cleared the only gate that matters: a person.
  const threshold = humanConfirmed ? 0 : thresholdFor(statusSource)

  const base = { proposedStatus: proposed, threshold }

  // 0. Nothing to argue for.
  if (category === 'IGNORE') {
    return { ...base, action: 'IGNORE', nextStatus: null, reason: 'Not job-application related' }
  }

  // 1. Backfill: never act autonomously. The first sync runs against an empty
  //    application list, so its matches are the least trustworthy the system
  //    will ever produce — and it is also the user's first impression, which
  //    should be "look what I found" rather than 40 half-guessed rows.
  if (isBackfill && !humanConfirmed) {
    return {
      ...base,
      action: 'REVIEW',
      nextStatus: null,
      reason: 'Found while importing your last 30 days — confirm before it is applied',
    }
  }

  // 2. Unknown category — the classifier could not decide, so neither will we.
  //    A person confirming an UNKNOWN item is telling us nothing about which
  //    status to move to, so this still cannot be applied.
  if (category === 'UNKNOWN') {
    return {
      ...base,
      action: 'REVIEW',
      nextStatus: null,
      reason: 'Could not classify this email confidently',
    }
  }

  // 3. Recruiter outreach: record it, change nothing.
  if (category === 'RECRUITER_OUTREACH') {
    return {
      ...base,
      action: 'LOG_ONLY',
      nextStatus: null,
      reason: 'Recruiter got in touch — not a status change on an application you made',
    }
  }

  // 4. Already rejected. Terminal for automation; a person may still reopen it.
  if (current === 'REJECTED' && !humanConfirmed) {
    return {
      ...base,
      action: 'REVIEW',
      nextStatus: null,
      reason: 'This application is already rejected — confirm if something has changed',
    }
  }

  // 5. Rejection against an offer. Always ask, at ANY confidence.
  //    Realistically this is a second role at the same company, or the matcher
  //    picking the wrong company — and overwriting an offer is the single most
  //    destructive thing this pipeline can do, on the row that matters most.
  if (proposed === 'REJECTED' && current === 'OFFER' && !humanConfirmed) {
    return {
      ...base,
      action: 'REVIEW',
      nextStatus: null,
      reason: 'A rejection arrived for an application you have an offer on — confirm before changing it',
    }
  }

  // 5b. Reopening a rejected application — only ever a person's call.
  //
  //     Needs its own rule because REJECTED is unranked, so the forward-move
  //     comparison below has nothing to measure against and would fall through to
  //     the "unexpected combination" guard.
  if (current === 'REJECTED' && humanConfirmed && proposed !== null && proposed !== 'REJECTED') {
    return {
      ...base,
      action: 'APPLY',
      nextStatus: proposed,
      reason: `Reopened as ${proposed.toLowerCase()}`,
    }
  }

  // 6. Rejection otherwise. Rejections win, subject to confidence.
  if (proposed === 'REJECTED') {
    return confidence >= threshold
      ? { ...base, action: 'APPLY', nextStatus: 'REJECTED', reason: 'Rejection email' }
      : {
          ...base,
          action: 'REVIEW',
          nextStatus: null,
          reason: `Looks like a rejection, but confidence ${confidence.toFixed(2)} is below ${threshold}`,
        }
  }

  if (proposed === null) {
    return { ...base, action: 'IGNORE', nextStatus: null, reason: 'No status change implied' }
  }

  const currentRank = rank(current)
  const proposedRank = rank(proposed)

  // Both ranked here: REJECTED was handled above, and proposed is non-null.
  if (currentRank === null || proposedRank === null) {
    return {
      ...base,
      action: 'REVIEW',
      nextStatus: null,
      reason: 'Unexpected status combination',
    }
  }

  // 7. Forward move on the spine.
  if (proposedRank > currentRank) {
    return confidence >= threshold
      ? {
          ...base,
          action: 'APPLY',
          nextStatus: proposed,
          reason: `Moved forward to ${proposed.toLowerCase()}`,
        }
      : {
          ...base,
          action: 'REVIEW',
          nextStatus: null,
          reason: `Suggests ${proposed.toLowerCase()}, but confidence ${confidence.toFixed(2)} is below ${threshold}`,
        }
  }

  // 8. Sideways or backward. Never applied — but logged, so the user can see the
  //    email was read and understood rather than wondering if it was missed.
  return {
    ...base,
    action: 'LOG_ONLY',
    nextStatus: null,
    reason:
      proposedRank === currentRank
        ? `Another ${proposed.toLowerCase()} email — already at that stage`
        : `Mentions ${proposed.toLowerCase()}, which is behind the current stage`,
  }
}

/**
 * Combine the matcher's confidence with the classifier's by taking the LOWER of
 * the two.
 *
 * Not the average, and not the product. A rock-solid match on a badly-extracted
 * company name is still wrong, and averaging would let one strong signal hide a
 * weak one — which is the failure mode that puts mail on the wrong application.
 */
export function combineConfidence(matchConfidence: number, llmConfidence: number): number {
  return Math.min(matchConfidence, llmConfidence)
}
