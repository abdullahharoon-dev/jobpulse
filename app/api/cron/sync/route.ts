import { NextResponse, type NextRequest } from 'next/server'

import { safeCompare } from '@/lib/crypto'
import { syncAllConnections } from '@/lib/sync'

/**
 * Gmail sync, invoked by Vercel Cron every 20 minutes.
 *
 * Runs on the Node runtime because Prisma and the Google client both need it, and
 * with a generous maxDuration because the backfill can process up to 300
 * messages on a first connect.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

function authorised(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  // Fail closed. An unset secret must not mean "open to the world" — this
  // endpoint reads mailboxes.
  if (!secret) return false

  const header = request.headers.get('authorization') ?? ''
  const prefix = 'Bearer '
  if (!header.startsWith(prefix)) return false

  // Constant-time: a plain === would leak the secret's prefix through timing.
  return safeCompare(header.slice(prefix.length), secret)
}

export async function GET(request: NextRequest) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()

  try {
    const summaries = await syncAllConnections()

    const totals = summaries.reduce(
      (acc, summary) => ({
        enumerated: acc.enumerated + summary.enumerated,
        alreadySeen: acc.alreadySeen + summary.alreadySeen,
        retried: acc.retried + summary.retried,
        processed: acc.processed + summary.processed,
        droppedByPrefilter: acc.droppedByPrefilter + summary.droppedByPrefilter,
        droppedByStageA: acc.droppedByStageA + summary.droppedByStageA,
        applied: acc.applied + summary.applied,
        autoCreated: acc.autoCreated + summary.autoCreated,
        queuedForReview: acc.queuedForReview + summary.queuedForReview,
        loggedOnly: acc.loggedOnly + summary.loggedOnly,
        errors: acc.errors + summary.errors,
      }),
      {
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
      },
    )

    return NextResponse.json({
      ok: true,
      connections: summaries.length,
      durationMs: Date.now() - startedAt,
      totals,
      // Per-connection detail with the email address and user id stripped —
      // cron logs are not the place for user identifiers.
      results: summaries.map((summary) => {
        const redacted: Partial<typeof summary> = { ...summary }
        delete redacted.email
        delete redacted.userId
        return redacted
      }),
    })
  } catch (error) {
    // A throw here means the run failed *before* any cursor was advanced, so the
    // next run retries the same window.
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      },
      { status: 500 },
    )
  }
}

/** Vercel Cron issues GET; POST is accepted so the route can be triggered manually. */
export const POST = GET
