import type { ProcessedOutcome } from '@/generated/prisma/enums'
import type { GmailConnectionModel } from '@/generated/prisma/models'
import {
  applyStatusChange,
  createApplicationFromEmail,
  logMatchedEvent,
  queueForReview,
  type EmailContext,
} from '@/lib/apply'
import { classify } from '@/lib/classify'
import { db } from '@/lib/db'
import { GmailAuthError, gmailClientFor, isAuthRevoked, type GmailClient } from '@/lib/gmail/client'
import { enumerateMessages, type EnumerationMode } from '@/lib/gmail/enumerate'
import { fetchBodyText, fetchMetadata } from '@/lib/gmail/fetch'
import { prefilter } from '@/lib/gmail/prefilter'
import { findMatch } from '@/lib/match'
import { combineConfidence, decide } from '@/lib/transitions'

/**
 * The sync funnel.
 *
 * Each step is cheaper than the one after it, so the expensive steps see very
 * little traffic:
 *
 *   enumerate → already seen? → headers → prefilter → Stage A → Stage B
 *             → match → decide → apply/queue → record
 *
 * Two invariants hold the whole thing together:
 *
 *   1. The cursor advances only after the entire batch succeeds. Advancing
 *      per-message and then timing out would make the skipped messages
 *      permanently invisible — Gmail never mentions them again.
 *
 *   2. Every message is processed inside its own try/catch and recorded in
 *      ProcessedMessage. One malformed email cannot take down the batch, and a
 *      retried run is a no-op rather than a duplicate.
 */

/**
 * How many times a transiently-failed message is reattempted before it is left
 * alone. Five spans several hours of a twenty-minute cron — long enough to ride
 * out a rate-limit window, short enough that a permanently-broken message stops
 * costing calls forever.
 */
export const MAX_RETRY_ATTEMPTS = 5

export type MessageOutcome = {
  messageId: string
  outcome: ProcessedOutcome
  detail: string
}

export type SyncSummary = {
  userId: string
  email: string
  mode: EnumerationMode
  enumerated: number
  /** Skipped because ProcessedMessage already had them at a settled outcome. */
  alreadySeen: number
  /** Earlier transient failures folded back in for another attempt. */
  retried: number
  processed: number
  droppedByPrefilter: number
  droppedByStageA: number
  applied: number
  autoCreated: number
  queuedForReview: number
  loggedOnly: number
  errors: number
  truncated: boolean
  cursorAdvanced: boolean
  /** Set when the whole run failed; the cursor is then left untouched. */
  fatalError?: string
}

function emptySummary(connection: GmailConnectionModel): SyncSummary {
  return {
    userId: connection.userId,
    email: connection.email,
    mode: 'INCREMENTAL',
    enumerated: 0,
    alreadySeen: 0,
    retried: 0,
    processed: 0,
    droppedByPrefilter: 0,
    droppedByStageA: 0,
    applied: 0,
    autoCreated: 0,
    queuedForReview: 0,
    loggedOnly: 0,
    errors: 0,
    truncated: false,
    cursorAdvanced: false,
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

async function recordProcessed(
  userId: string,
  messageId: string,
  outcome: ProcessedOutcome,
  detail: string,
): Promise<void> {
  // upsert, not create: a concurrent or retried run must not fail on the unique
  // constraint — being idempotent is the entire point of this table.
  await db.processedMessage.upsert({
    where: { userId_gmailMessageId: { userId, gmailMessageId: messageId } },
    create: { userId, gmailMessageId: messageId, outcome, detail: detail.slice(0, 500) },
    update: {
      outcome,
      detail: detail.slice(0, 500),
      processedAt: new Date(),
      // Bounds the retry loop below.
      attempts: { increment: 1 },
    },
  })
}

// ---------------------------------------------------------------------------
// Per-message pipeline
// ---------------------------------------------------------------------------

async function processMessage(
  gmail: GmailClient,
  connection: GmailConnectionModel,
  messageId: string,
  isBackfill: boolean,
): Promise<MessageOutcome> {
  const userId = connection.userId

  const message = await fetchMetadata(gmail, messageId)
  if (!message) {
    return { messageId, outcome: 'ERROR', detail: 'Message could not be fetched' }
  }

  const email: EmailContext = {
    messageId: message.id,
    threadId: message.threadId,
    subject: message.subject,
    receivedAt: message.receivedAt,
  }

  // --- Free tier -----------------------------------------------------------
  const filtered = prefilter({
    from: message.from,
    subject: message.subject,
    snippet: message.snippet,
    headers: message.headers,
    labelIds: message.labelIds,
  })

  if (!filtered.pass) {
    return { messageId, outcome: 'IGNORED_PREFILTER', detail: filtered.reason }
  }

  // --- Stage A, then Stage B ----------------------------------------------
  const classification = await classify(
    { from: message.from, subject: message.subject, snippet: message.snippet },
    () => fetchBodyText(gmail, messageId),
  )

  if (classification.kind === 'IRRELEVANT') {
    return { messageId, outcome: 'IGNORED_STAGE_A', detail: 'Not about your own job application' }
  }

  if (classification.kind === 'FAILED') {
    // The classifier is unavailable or produced nothing usable. Queue it rather
    // than dropping it — silently losing a rejection is the worse outcome.
    await queueForReview({
      userId,
      email,
      fromAddress: message.from,
      snippet: message.snippet,
      category: 'UNKNOWN',
      company: null,
      jobTitle: null,
      confidence: 0,
      suggestedApplicationId: null,
      proposedStatus: null,
      reason: `Could not classify this email automatically (${classification.stage}: ${classification.error})`,
    })
    // Recorded as ERROR, not REVIEW, because the cause is usually transient — a
    // rate limit or a blip. REVIEW is a *decision*, and marking a transient
    // failure as one would freeze it: the idempotency skip would stop any later
    // run from ever reclassifying it. The ReviewItem above still appears in the
    // queue meanwhile, and upserts with the real category once a retry succeeds.
    return {
      messageId,
      outcome: 'ERROR',
      detail: `Classification failed at stage ${classification.stage}: ${classification.error}`,
    }
  }

  const extracted = classification.result

  if (extracted.category === 'IGNORE') {
    return { messageId, outcome: 'IGNORED_STAGE_A', detail: 'Classified as not job-related' }
  }

  // --- Match ---------------------------------------------------------------
  const match = await findMatch({
    userId,
    company: extracted.company,
    jobTitle: extracted.jobTitle,
    from: message.from,
    threadId: message.threadId,
  })

  const confidence = combineConfidence(match.confidence, extracted.confidence)

  // --- No match ------------------------------------------------------------
  if (!match.applicationId) {
    // A confirmation for an application we have no record of is worth creating —
    // but never during the backfill, when the list is empty and *everything*
    // looks unmatched.
    if (extracted.category === 'CONFIRMATION' && extracted.company && !isBackfill) {
      const applicationId = await createApplicationFromEmail({
        userId,
        company: extracted.company,
        jobTitle: extracted.jobTitle,
        status: 'APPLIED',
        email,
        statusSource: 'EMAIL',
        createdBy: 'sync',
      })
      return {
        messageId,
        outcome: 'AUTO_CREATED',
        detail: `Created ${extracted.company} from a confirmation email (${applicationId})`,
      }
    }

    await queueForReview({
      userId,
      email,
      fromAddress: message.from,
      snippet: message.snippet,
      category: extracted.category,
      company: extracted.company,
      jobTitle: extracted.jobTitle,
      confidence,
      suggestedApplicationId: null,
      proposedStatus: null,
      reason: match.reason,
    })
    return { messageId, outcome: 'REVIEW', detail: match.reason }
  }

  // --- Decide --------------------------------------------------------------
  const application = await db.application.findUnique({
    where: { id: match.applicationId },
    select: { id: true, company: true, status: true, statusSource: true },
  })
  if (!application) {
    return { messageId, outcome: 'ERROR', detail: 'Matched application no longer exists' }
  }

  const decision = decide({
    current: application.status,
    statusSource: application.statusSource,
    category: extracted.category,
    confidence,
    isBackfill,
  })

  switch (decision.action) {
    case 'APPLY': {
      await applyStatusChange({
        applicationId: application.id,
        currentStatus: application.status,
        nextStatus: decision.nextStatus!,
        description: `${decision.reason} — from "${message.subject}"`,
        email,
        // The pipeline acted alone, so a later manual edit can raise the bar.
        statusSource: 'EMAIL',
      })
      return {
        messageId,
        outcome: 'MATCHED',
        detail: `${application.status} → ${decision.nextStatus} (${match.signal}, confidence ${confidence.toFixed(2)})`,
      }
    }

    case 'REVIEW': {
      await queueForReview({
        userId,
        email,
        fromAddress: message.from,
        snippet: message.snippet,
        category: extracted.category,
        company: extracted.company,
        jobTitle: extracted.jobTitle,
        confidence,
        suggestedApplicationId: application.id,
        proposedStatus: decision.proposedStatus,
        reason: `${match.reason}. ${decision.reason}`,
      })
      return { messageId, outcome: 'REVIEW', detail: decision.reason }
    }

    case 'LOG_ONLY': {
      await logMatchedEvent({
        applicationId: application.id,
        description: `${decision.reason} — "${message.subject}"`,
        email,
      })
      return { messageId, outcome: 'NO_ACTION', detail: decision.reason }
    }

    case 'IGNORE':
    default:
      return { messageId, outcome: 'IGNORED_STAGE_A', detail: decision.reason }
  }
}

// ---------------------------------------------------------------------------
// Per-user run
// ---------------------------------------------------------------------------

export async function syncConnection(connection: GmailConnectionModel): Promise<SyncSummary> {
  const summary = emptySummary(connection)

  let gmail: GmailClient
  try {
    gmail = gmailClientFor(connection)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await db.gmailConnection.update({
      where: { userId: connection.userId },
      data: {
        lastSyncError: message,
        status: error instanceof GmailAuthError && error.requiresReconnect ? 'REVOKED' : 'ERROR',
      },
    })
    return { ...summary, fatalError: message }
  }

  let enumeration
  try {
    enumeration = await enumerateMessages(gmail, {
      historyId: connection.historyId,
      lastSyncedAt: connection.lastSyncedAt,
      backfillCompleted: connection.backfillCompletedAt !== null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await db.gmailConnection.update({
      where: { userId: connection.userId },
      data: {
        lastSyncError: message,
        // A revoked grant is terminal until the user reconnects; anything else is
        // transient and the same window is retried next run.
        status: isAuthRevoked(error) ? 'REVOKED' : 'ERROR',
      },
    })
    return { ...summary, fatalError: message }
  }

  summary.mode = enumeration.mode
  summary.enumerated = enumeration.messageIds.length
  summary.truncated = enumeration.truncated

  // Skip anything already SETTLED. This is what makes a retried cron a no-op
  // rather than a source of duplicate timeline events and duplicate LLM spend.
  //
  // ERROR is deliberately excluded: those are transient failures (rate limits,
  // network blips) and must be reattempted, or one bad minute would permanently
  // orphan every message caught in it.
  const seen = await db.processedMessage.findMany({
    where: {
      userId: connection.userId,
      gmailMessageId: { in: enumeration.messageIds },
      outcome: { not: 'ERROR' },
    },
    select: { gmailMessageId: true },
  })
  const seenIds = new Set(seen.map((row) => row.gmailMessageId))
  const fresh = enumeration.messageIds.filter((id) => !seenIds.has(id))
  summary.alreadySeen = seenIds.size

  // Re-enumerate transient failures explicitly.
  //
  // Un-skipping them is not enough: incremental enumeration only returns what is
  // NEW since the Gmail cursor, so a message that failed during an earlier batch
  // now sits behind the cursor and would never be offered again. Without this it
  // would be orphaned permanently by one bad minute.
  const retryable = await db.processedMessage.findMany({
    where: {
      userId: connection.userId,
      outcome: 'ERROR',
      attempts: { lt: MAX_RETRY_ATTEMPTS },
    },
    select: { gmailMessageId: true },
    orderBy: { processedAt: 'asc' },
    take: 100,
  })

  const retryIds = retryable
    .map((row) => row.gmailMessageId)
    .filter((id) => !fresh.includes(id))

  summary.retried = retryIds.length
  const todo = [...fresh, ...retryIds]

  /**
   * A retried message is always treated as backfill — routed to the review queue,
   * never auto-applied or auto-created.
   *
   * Two reasons. First, retries are usually messages from the original backfill
   * window, and by the time they are reattempted `backfillCompletedAt` is set, so
   * without this they would slip into normal incremental handling and auto-create
   * the very rows decision 7 exists to prevent. Second, and independently: a
   * message that already failed classification once is precisely the kind this
   * app should ask about rather than act on.
   */
  const retrySet = new Set(retryIds)

  let authRevoked = false

  // Small gap between messages. Each one can make two model calls, and free
  // tiers limit tokens per minute as well as requests — without pacing, a large
  // backfill throttles itself part-way through.
  const gapMs = Number(process.env.SYNC_MESSAGE_GAP_MS ?? 250)
  let first = true

  for (const messageId of todo) {
    if (!first && gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs))
    first = false

    try {
      const result = await processMessage(
        gmail,
        connection,
        messageId,
        enumeration.isBackfill || retrySet.has(messageId),
      )
      await recordProcessed(connection.userId, messageId, result.outcome, result.detail)

      summary.processed += 1
      switch (result.outcome) {
        case 'IGNORED_PREFILTER':
          summary.droppedByPrefilter += 1
          break
        case 'IGNORED_STAGE_A':
          summary.droppedByStageA += 1
          break
        case 'MATCHED':
          summary.applied += 1
          break
        case 'AUTO_CREATED':
          summary.autoCreated += 1
          break
        case 'REVIEW':
          summary.queuedForReview += 1
          break
        case 'NO_ACTION':
          summary.loggedOnly += 1
          break
        case 'ERROR':
          summary.errors += 1
          break
      }
    } catch (error) {
      // One bad message must not end the batch.
      const message = error instanceof Error ? error.message : String(error)
      summary.errors += 1
      await recordProcessed(connection.userId, messageId, 'ERROR', message)

      // A revoked grant is the exception: every remaining message would fail the
      // same way, so stop rather than burn the whole batch discovering that.
      if (isAuthRevoked(error)) {
        authRevoked = true
        break
      }
    }
  }

  if (authRevoked) {
    await db.gmailConnection.update({
      where: { userId: connection.userId },
      data: {
        status: 'REVOKED',
        lastSyncError: 'Gmail access was revoked. Reconnect to resume syncing.',
      },
    })
    return { ...summary, fatalError: 'Gmail access revoked' }
  }

  // Only now, with the batch finished, is it safe to move the cursor.
  await db.gmailConnection.update({
    where: { userId: connection.userId },
    data: {
      historyId: enumeration.nextHistoryId ?? connection.historyId,
      lastSyncedAt: new Date(),
      lastSyncError: null,
      status: 'ACTIVE',
      // Marking the backfill complete is what flips the pipeline out of
      // review-everything mode.
      ...(enumeration.isBackfill ? { backfillCompletedAt: new Date() } : {}),
    },
  })

  summary.cursorAdvanced = enumeration.nextHistoryId !== null
  return summary
}

export async function syncAllConnections(): Promise<SyncSummary[]> {
  const connections = await db.gmailConnection.findMany({
    where: { status: { in: ['ACTIVE', 'ERROR'] } },
  })

  const summaries: SyncSummary[] = []
  // Sequential on purpose: parallel users would multiply Gmail and Anthropic
  // rate-limit pressure for no benefit at this scale.
  for (const connection of connections) {
    summaries.push(await syncConnection(connection))
  }
  return summaries
}
