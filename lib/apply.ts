import type { ApplicationStatus, EmailCategory, StatusSource } from '@/generated/prisma/enums'
import { db } from '@/lib/db'
import { normalizeCompany, normalizeCompanyCompact, normalizeTitle } from '@/lib/normalize'

/**
 * Every write that changes an application because of an email.
 *
 * Extracted from the sync pipeline so the review queue reuses it verbatim. There
 * is exactly one function that moves a status and exactly one that writes a
 * timeline event, whether the decision came from the classifier or from a person
 * clicking Confirm — which is what keeps the two paths from drifting apart.
 */

export type EmailContext = {
  messageId: string
  threadId: string
  subject: string
  receivedAt: Date
}

export async function applyStatusChange(params: {
  applicationId: string
  currentStatus: ApplicationStatus
  nextStatus: ApplicationStatus
  description: string
  email: EmailContext
  /**
   * MANUAL when a person confirmed it, EMAIL when the pipeline acted alone.
   * This is what later raises the auto-apply bar on a row a human has touched.
   */
  statusSource: StatusSource
}): Promise<void> {
  const now = new Date()

  await db.$transaction(async (tx) => {
    await tx.application.update({
      where: { id: params.applicationId },
      data: {
        status: params.nextStatus,
        statusSource: params.statusSource,
        statusSetAt: now,
        lastActivityAt: now,
      },
    })

    await tx.timelineEvent.create({
      data: {
        applicationId: params.applicationId,
        type: 'STATUS_CHANGE',
        description: params.description,
        // The evidence was an email even when a person made the call, so the
        // timeline shows where the information came from.
        source: 'EMAIL',
        fromStatus: params.currentStatus,
        toStatus: params.nextStatus,
        gmailMessageId: params.email.messageId,
        // Recording the thread is what lets the NEXT email in this conversation
        // match instantly, with no company extraction and nothing to get wrong.
        gmailThreadId: params.email.threadId,
        occurredAt: params.email.receivedAt,
      },
    })
  })
}

export async function logMatchedEvent(params: {
  applicationId: string
  description: string
  email: EmailContext
}): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.timelineEvent.create({
      data: {
        applicationId: params.applicationId,
        type: 'EMAIL_MATCHED',
        description: params.description,
        source: 'EMAIL',
        gmailMessageId: params.email.messageId,
        gmailThreadId: params.email.threadId,
        occurredAt: params.email.receivedAt,
      },
    })
    await tx.application.update({
      where: { id: params.applicationId },
      data: { lastActivityAt: new Date() },
    })
  })
}

export async function createApplicationFromEmail(params: {
  userId: string
  company: string
  jobTitle: string | null
  status: ApplicationStatus
  email: EmailContext
  /** MANUAL when created from a confirmed review item. */
  statusSource: StatusSource
  createdBy: 'sync' | 'review'
}): Promise<string> {
  const title = params.jobTitle ?? 'Unknown role'

  const application = await db.application.create({
    data: {
      userId: params.userId,
      company: params.company,
      companyNormalized: normalizeCompany(params.company),
      companyCompact: normalizeCompanyCompact(params.company),
      title,
      titleNormalized: normalizeTitle(title),
      status: params.status,
      statusSource: params.statusSource,
      statusSetAt: params.email.receivedAt,
      appliedAt: params.status === 'SAVED' ? null : params.email.receivedAt,
      lastActivityAt: params.email.receivedAt,
    },
  })

  await db.timelineEvent.create({
    data: {
      applicationId: application.id,
      type: 'CREATED',
      description:
        params.createdBy === 'review'
          ? `Created from an email you confirmed — ${params.company}`
          : `Created automatically from a confirmation email from ${params.company}`,
      source: 'EMAIL',
      toStatus: params.status,
      gmailMessageId: params.email.messageId,
      gmailThreadId: params.email.threadId,
      occurredAt: params.email.receivedAt,
    },
  })

  return application.id
}

export async function queueForReview(params: {
  userId: string
  email: EmailContext
  fromAddress: string
  snippet: string
  category: EmailCategory
  company: string | null
  jobTitle: string | null
  confidence: number
  suggestedApplicationId: string | null
  proposedStatus: ApplicationStatus | null
  reason: string
}): Promise<void> {
  const fromName = params.fromAddress.match(/^(.*?)</)?.[1]?.trim().replace(/^"|"$/g, '') || null

  const payload = {
    category: params.category,
    confidence: params.confidence,
    suggestedApplicationId: params.suggestedApplicationId,
    proposedStatus: params.proposedStatus,
    matchReason: params.reason,
  }

  await db.reviewItem.upsert({
    where: {
      userId_gmailMessageId: { userId: params.userId, gmailMessageId: params.email.messageId },
    },
    create: {
      userId: params.userId,
      gmailMessageId: params.email.messageId,
      gmailThreadId: params.email.threadId,
      fromAddress: params.fromAddress,
      fromName,
      subject: params.email.subject,
      // Gmail's own preview text. This plus sender and subject is what makes the
      // review card recognisable without ever storing the message body.
      snippet: params.snippet,
      receivedAt: params.email.receivedAt,
      extracted: {
        category: params.category,
        company: params.company,
        jobTitle: params.jobTitle,
        confidence: params.confidence,
      },
      state: 'PENDING',
      ...payload,
    },
    update: payload,
  })
}
