'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import type { ApplicationStatus, EmailCategory } from '@/generated/prisma/enums'
import {
  applyStatusChange,
  createApplicationFromEmail,
  logMatchedEvent,
  type EmailContext,
} from '@/lib/apply'
import { db } from '@/lib/db'
import { requireUserIdOrThrow } from '@/lib/session'
import { decide } from '@/lib/transitions'

/**
 * Review-queue actions.
 *
 * Confirming reuses the SAME decide() rules and the SAME write helpers as
 * auto-sync, with `humanConfirmed: true`. That flag drops the gates that exist to
 * restrain automation (confidence thresholds, the backfill hold, the
 * rejection-over-offer escalation) while keeping the one that protects data
 * integrity (never move backward on the spine).
 *
 * The alternative — writing a separate "just apply it" path here — would mean two
 * places that mutate status, which is exactly how the two drift apart.
 */

export type ReviewActionResult = { ok: true; message: string } | { ok: false; error: string }

const idSchema = z.string().min(1)

function emailContextOf(item: {
  gmailMessageId: string
  gmailThreadId: string
  subject: string
  receivedAt: Date
}): EmailContext {
  return {
    messageId: item.gmailMessageId,
    threadId: item.gmailThreadId,
    subject: item.subject,
    receivedAt: item.receivedAt,
  }
}

async function loadItem(userId: string, reviewItemId: string) {
  return db.reviewItem.findFirst({
    where: { id: reviewItemId, userId, state: 'PENDING' },
  })
}

async function markResolved(reviewItemId: string, state: 'CONFIRMED' | 'DISMISSED') {
  await db.reviewItem.update({
    where: { id: reviewItemId },
    data: { state, resolvedAt: new Date() },
  })
}

function revalidate() {
  revalidatePath('/review')
  revalidatePath('/applications')
}

/**
 * Apply a review item to an application.
 *
 * `applicationId` is optional: omitted, it uses the suggestion; supplied, it lets
 * the user correct a wrong guess without losing the email.
 */
export async function confirmReviewItem(
  reviewItemId: string,
  applicationId?: string,
): Promise<ReviewActionResult> {
  const userId = await requireUserIdOrThrow()

  if (!idSchema.safeParse(reviewItemId).success) return { ok: false, error: 'Invalid item' }

  const item = await loadItem(userId, reviewItemId)
  if (!item) return { ok: false, error: 'That item is no longer waiting for review' }

  const targetId = applicationId ?? item.suggestedApplicationId
  if (!targetId) {
    return {
      ok: false,
      error: 'Pick an application to link this to, or create a new one',
    }
  }

  // Scoped to userId, so another tenant's application is simply not found.
  const application = await db.application.findFirst({
    where: { id: targetId, userId },
    select: { id: true, company: true, status: true, statusSource: true },
  })
  if (!application) return { ok: false, error: 'Application not found' }

  const decision = decide({
    current: application.status,
    statusSource: application.statusSource,
    category: item.category,
    confidence: item.confidence,
    humanConfirmed: true,
  })

  const email = emailContextOf(item)

  if (decision.action === 'APPLY' && decision.nextStatus) {
    await applyStatusChange({
      applicationId: application.id,
      currentStatus: application.status,
      nextStatus: decision.nextStatus,
      description: `${decision.reason} — confirmed by you from "${item.subject}"`,
      email,
      // A person made this call, so future automatic changes face the higher bar.
      statusSource: 'MANUAL',
    })
    await markResolved(reviewItemId, 'CONFIRMED')
    revalidate()
    return {
      ok: true,
      message: `${application.company} moved to ${decision.nextStatus.toLowerCase()}`,
    }
  }

  // The rank rule held: the email is real and now linked, but it does not move
  // this application. Recording it still adds the thread id, which is what makes
  // the next email in the conversation match instantly.
  await logMatchedEvent({
    applicationId: application.id,
    description: `${decision.reason} — confirmed by you from "${item.subject}"`,
    email,
  })
  await markResolved(reviewItemId, 'CONFIRMED')
  revalidate()
  return {
    ok: true,
    message: `Linked to ${application.company}. ${decision.reason}`,
  }
}

const CATEGORY_TO_STATUS: Record<EmailCategory, ApplicationStatus> = {
  CONFIRMATION: 'APPLIED',
  INTERVIEW_INVITE: 'INTERVIEWING',
  REJECTION: 'REJECTED',
  OFFER: 'OFFER',
  RECRUITER_OUTREACH: 'SAVED',
  IGNORE: 'SAVED',
  UNKNOWN: 'APPLIED',
}

const createSchema = z.object({
  company: z.string().trim().min(1, 'Company is required').max(200),
  title: z.string().trim().max(200).optional(),
})

/** Create a new application from a review item the matcher could not place. */
export async function createFromReviewItem(
  reviewItemId: string,
  input: { company: string; title?: string },
): Promise<ReviewActionResult> {
  const userId = await requireUserIdOrThrow()

  const item = await loadItem(userId, reviewItemId)
  if (!item) return { ok: false, error: 'That item is no longer waiting for review' }

  const parsed = createSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid details' }
  }

  const applicationId = await createApplicationFromEmail({
    userId,
    company: parsed.data.company,
    jobTitle: parsed.data.title ?? null,
    status: CATEGORY_TO_STATUS[item.category],
    email: emailContextOf(item),
    statusSource: 'MANUAL',
    createdBy: 'review',
  })

  await markResolved(reviewItemId, 'CONFIRMED')
  revalidate()

  return {
    ok: true,
    message: `Created ${parsed.data.company} (${applicationId.slice(0, 8)}…)`,
  }
}

/**
 * Dismiss an item.
 *
 * The row is kept as DISMISSED rather than deleted: ProcessedMessage already
 * stops the message being reconsidered, and keeping the decision means a user can
 * see what they dismissed rather than wondering where an email went.
 */
export async function dismissReviewItem(reviewItemId: string): Promise<ReviewActionResult> {
  const userId = await requireUserIdOrThrow()

  const item = await loadItem(userId, reviewItemId)
  if (!item) return { ok: false, error: 'That item is no longer waiting for review' }

  await markResolved(reviewItemId, 'DISMISSED')
  revalidate()
  return { ok: true, message: 'Dismissed' }
}

/** Bulk dismiss, for working through a first-run import quickly. */
export async function dismissAllPending(): Promise<ReviewActionResult> {
  const userId = await requireUserIdOrThrow()

  const { count } = await db.reviewItem.updateMany({
    where: { userId, state: 'PENDING' },
    data: { state: 'DISMISSED', resolvedAt: new Date() },
  })

  revalidate()
  return { ok: true, message: `Dismissed ${count} item${count === 1 ? '' : 's'}` }
}
