import { isHistoryExpired, type GmailClient } from '@/lib/gmail/client'
import { withRetry } from '@/lib/retry'

/**
 * Work out which messages to look at.
 *
 * Three paths, and which one runs is decided by the stored cursor rather than by
 * configuration:
 *
 *   1. No cursor at all  → first connect: backfill a fixed window.
 *   2. Cursor present    → history.list, the incremental path.
 *   3. Cursor expired    → timestamp query, then re-establish a fresh cursor.
 *
 * Path 3 is normal operation, not an error: Google retains only about a week of
 * history, so leaving the app idle for ten days expires the cursor every time.
 */

export const DEFAULT_BACKFILL_DAYS = Number(process.env.BACKFILL_DAYS ?? 30)

/**
 * Cap on the first import. A very old mailbox could otherwise return thousands of
 * candidates on day one, blow the function's time limit, and leave the user with
 * a review queue nobody would work through.
 */
export const BACKFILL_MESSAGE_CAP = 300

export type EnumerationMode = 'BACKFILL' | 'INCREMENTAL' | 'TIMESTAMP_FALLBACK'

export type Enumeration = {
  messageIds: string[]
  /**
   * Cursor to store *after* the batch succeeds. Null means leave the stored one
   * alone.
   */
  nextHistoryId: string | null
  mode: EnumerationMode
  /** True on the first import, which routes everything to the review queue. */
  isBackfill: boolean
  /** Set when the cap was hit, so the caller can say so rather than pretend. */
  truncated: boolean
}

/** Gmail's `after:` accepts epoch seconds, which avoids all timezone ambiguity. */
function afterQuery(since: Date): string {
  return `after:${Math.floor(since.getTime() / 1000)}`
}

async function currentHistoryId(gmail: GmailClient): Promise<string | null> {
  const profile = await withRetry(() => gmail.users.getProfile({ userId: 'me' }))
  return profile.data.historyId ?? null
}

/**
 * List message ids matching a query, following pagination up to `cap`.
 *
 * No label restriction: rejections are routinely auto-filtered into Promotions
 * or archived before the user ever sees them, so restricting to INBOX would miss
 * exactly the mail that matters most.
 */
async function listByQuery(
  gmail: GmailClient,
  query: string,
  cap: number,
): Promise<{ ids: string[]; truncated: boolean }> {
  const ids: string[] = []
  let pageToken: string | undefined

  do {
    const page = await withRetry(() =>
      gmail.users.messages.list({
        userId: 'me',
        q: query,
        maxResults: Math.min(500, cap - ids.length),
        pageToken,
      }),
    )

    for (const message of page.data.messages ?? []) {
      if (message.id) ids.push(message.id)
    }

    pageToken = page.data.nextPageToken ?? undefined
  } while (pageToken && ids.length < cap)

  return { ids: ids.slice(0, cap), truncated: Boolean(pageToken) && ids.length >= cap }
}

async function listByHistory(
  gmail: GmailClient,
  startHistoryId: string,
): Promise<{ ids: string[]; nextHistoryId: string | null }> {
  const ids = new Set<string>()
  let pageToken: string | undefined
  let latestHistoryId: string | null = null

  do {
    const page = await withRetry(() =>
      gmail.users.history.list({
        userId: 'me',
        startHistoryId,
        // Only additions matter. Label changes and deletions cannot tell us
        // anything new about an application.
        historyTypes: ['messageAdded'],
        maxResults: 500,
        pageToken,
      }),
    )

    latestHistoryId = page.data.historyId ?? latestHistoryId

    for (const record of page.data.history ?? []) {
      for (const added of record.messagesAdded ?? []) {
        const id = added.message?.id
        // Skip the user's own sent mail and drafts — neither is inbound news.
        const labels = added.message?.labelIds ?? []
        if (!id) continue
        if (labels.includes('SENT') || labels.includes('DRAFT')) continue
        ids.add(id)
      }
    }

    pageToken = page.data.nextPageToken ?? undefined
  } while (pageToken)

  return { ids: [...ids], nextHistoryId: latestHistoryId }
}

export async function enumerateMessages(
  gmail: GmailClient,
  options: {
    historyId: string | null
    lastSyncedAt: Date | null
    backfillCompleted: boolean
    backfillDays?: number
    now?: Date
  },
): Promise<Enumeration> {
  const {
    historyId,
    lastSyncedAt,
    backfillCompleted,
    backfillDays = DEFAULT_BACKFILL_DAYS,
    now = new Date(),
  } = options

  // ---------------------------------------------------------------------------
  // 1. First connect — backfill.
  // ---------------------------------------------------------------------------
  if (!historyId || !backfillCompleted) {
    const since = new Date(now.getTime() - backfillDays * 86_400_000)
    const { ids, truncated } = await listByQuery(gmail, afterQuery(since), BACKFILL_MESSAGE_CAP)

    return {
      messageIds: ids,
      // Take the cursor from the profile, not from the query: it marks "the
      // mailbox as of now", so the next incremental run picks up exactly where
      // the backfill stopped.
      nextHistoryId: await currentHistoryId(gmail),
      mode: 'BACKFILL',
      isBackfill: true,
      truncated,
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Incremental — the normal path.
  // ---------------------------------------------------------------------------
  try {
    const { ids, nextHistoryId } = await listByHistory(gmail, historyId)
    return {
      messageIds: ids,
      nextHistoryId,
      mode: 'INCREMENTAL',
      isBackfill: false,
      truncated: false,
    }
  } catch (error) {
    if (!isHistoryExpired(error)) throw error

    // -------------------------------------------------------------------------
    // 3. Cursor expired — expected, not exceptional.
    // -------------------------------------------------------------------------
    // Fall back a little further than the last sync so a message that arrived
    // during the gap cannot slip between the two windows. Re-processing is free:
    // ProcessedMessage makes the whole pipeline idempotent.
    const since = lastSyncedAt
      ? new Date(lastSyncedAt.getTime() - 86_400_000)
      : new Date(now.getTime() - backfillDays * 86_400_000)

    const { ids, truncated } = await listByQuery(gmail, afterQuery(since), BACKFILL_MESSAGE_CAP)

    return {
      messageIds: ids,
      nextHistoryId: await currentHistoryId(gmail),
      mode: 'TIMESTAMP_FALLBACK',
      isBackfill: false,
      truncated,
    }
  }
}
