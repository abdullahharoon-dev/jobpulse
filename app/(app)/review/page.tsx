import Link from 'next/link'

import { DismissAll } from '@/components/review-bulk'
import { ReviewCard, type ApplicationOption, type ReviewItemView } from '@/components/review-card'
import { ButtonLink } from '@/components/ui/button-link'
import { applicationOptions } from '@/lib/applications'
import { db } from '@/lib/db'
import { displayStatus } from '@/lib/ghosted'
import { requireUserId } from '@/lib/session'

function formatReceived(date: Date): string {
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default async function ReviewPage() {
  const userId = await requireUserId()

  const [items, applications, connection] = await Promise.all([
    db.reviewItem.findMany({
      where: { userId, state: 'PENDING' },
      orderBy: { receivedAt: 'desc' },
      include: {
        suggestedApplication: {
          select: { id: true, company: true, title: true, status: true, lastActivityAt: true },
        },
      },
    }),
    applicationOptions(userId),
    db.gmailConnection.findUnique({ where: { userId } }),
  ])

  // The first import is the one time the queue is large and every item is
  // unmatched, so it gets its own framing rather than looking like a backlog.
  const isFirstImport = connection !== null && connection.backfillCompletedAt === null

  const views: ReviewItemView[] = items.map((item) => {
    const extracted = (item.extracted ?? {}) as { company?: string | null; jobTitle?: string | null }

    return {
      id: item.id,
      fromName: item.fromName,
      fromAddress: item.fromAddress,
      subject: item.subject,
      snippet: item.snippet,
      receivedAt: formatReceived(item.receivedAt),
      category: item.category,
      confidence: item.confidence,
      matchReason: item.matchReason,
      proposedStatus: item.proposedStatus,
      extractedCompany: extracted.company ?? null,
      extractedTitle: extracted.jobTitle ?? null,
      suggestion: item.suggestedApplication
        ? {
            id: item.suggestedApplication.id,
            company: item.suggestedApplication.company,
            title: item.suggestedApplication.title,
            status: displayStatus(item.suggestedApplication),
          }
        : null,
    }
  })

  const options: ApplicationOption[] = applications

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isFirstImport ? 'Import from your last 30 days' : 'Review queue'}
          </h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            {isFirstImport
              ? 'Here is what we found in your recent mail. Nothing has been created yet — tick off the ones that are real applications.'
              : 'Emails the sync wasn’t confident enough to apply on its own. Confirming teaches it the thread, so follow-ups in the same conversation match automatically.'}
          </p>
        </div>
        {views.length > 1 && <DismissAll count={views.length} />}
      </div>

      {views.length === 0 ? (
        <div className="mt-10 rounded-lg border border-dashed p-12 text-center">
          <h2 className="text-lg font-medium">Nothing to review</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            {connection
              ? 'Everything the sync found was confident enough to handle on its own. It checks again every 20 minutes.'
              : 'Connect Gmail and the first sync will bring your last 30 days here for you to confirm.'}
          </p>
          {!connection && (
            <div className="mt-6">
              <ButtonLink href="/settings/gmail">Connect Gmail</ButtonLink>
            </div>
          )}
        </div>
      ) : (
        <>
          <p className="mt-6 text-sm text-muted-foreground">
            {views.length} item{views.length === 1 ? '' : 's'} waiting ·{' '}
            <Link href="/applications" className="underline underline-offset-4">
              see your applications
            </Link>
          </p>
          <div className="mt-4 space-y-4">
            {views.map((item) => (
              <ReviewCard key={item.id} item={item} applications={options} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
