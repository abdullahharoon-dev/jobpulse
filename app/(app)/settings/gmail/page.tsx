import Link from 'next/link'

import { DisconnectGmail } from '@/components/gmail-connection'
import { ButtonLink } from '@/components/ui/button-link'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { relativeDays } from '@/lib/application-display'
import { db } from '@/lib/db'
import { requireUserId } from '@/lib/session'

const STATUS_COPY = {
  ACTIVE: 'Connected',
  REVOKED: 'Access was revoked — reconnect to resume syncing',
  ERROR: 'Last sync failed',
} as const

export default async function GmailSettingsPage({ searchParams }: PageProps<'/settings/gmail'>) {
  const userId = await requireUserId()
  const params = await searchParams

  const connection = await db.gmailConnection.findUnique({ where: { userId } })
  const pendingReviews = await db.reviewItem.count({ where: { userId, state: 'PENDING' } })

  const error = typeof params.error === 'string' ? params.error : null
  const connected = typeof params.connected === 'string' ? params.connected : null
  const disconnected = params.disconnected === '1'

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Gmail</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Read-only access, requested separately from signing in. Only the sender, subject line,
        Gmail&apos;s own preview snippet and the classification result are stored —{' '}
        <strong className="font-medium text-foreground">message bodies never are</strong>.{' '}
        <Link href="/privacy" className="underline underline-offset-4">
          How your data is handled
        </Link>
        .
      </p>

      {error && (
        <div className="mt-6 rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {connected && (
        <div className="mt-6 rounded-md border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
          Connected {connected}. The first sync will scan your last 30 days and put everything it
          finds in the review queue — nothing is created automatically.
        </div>
      )}
      {disconnected && (
        <div className="mt-6 rounded-md border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          Gmail disconnected and the stored token deleted.
        </div>
      )}

      <Card className="mt-8">
        <CardHeader>
          <CardTitle className="text-base">
            {connection ? connection.email : 'Not connected'}
          </CardTitle>
          <CardDescription>
            {connection
              ? STATUS_COPY[connection.status]
              : 'Connect a Gmail account to have your applications updated automatically.'}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {connection ? (
            <>
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    Last synced
                  </dt>
                  <dd className="mt-1">
                    {connection.lastSyncedAt
                      ? relativeDays(connection.lastSyncedAt)
                      : 'Not yet — the first sync runs within 20 minutes'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    First import
                  </dt>
                  <dd className="mt-1">
                    {connection.backfillCompletedAt
                      ? `Done ${relativeDays(connection.backfillCompletedAt)}`
                      : 'Pending'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    Connected
                  </dt>
                  <dd className="mt-1">{relativeDays(connection.connectedAt)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-muted-foreground">
                    Waiting for review
                  </dt>
                  <dd className="mt-1">
                    {pendingReviews > 0 ? (
                      <Link href="/review" className="underline underline-offset-4">
                        {pendingReviews} item{pendingReviews === 1 ? '' : 's'}
                      </Link>
                    ) : (
                      'Nothing'
                    )}
                  </dd>
                </div>
              </dl>

              {connection.lastSyncError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  <p className="font-medium">Last sync failed</p>
                  <p className="mt-1 break-words">{connection.lastSyncError}</p>
                  <p className="mt-2 text-xs">
                    The sync will retry the same window on its next run, so nothing has been lost.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 border-t pt-6">
                <DisconnectGmail email={connection.email} />
                <ButtonLink href="/api/gmail/connect" variant="outline" size="sm">
                  Reconnect
                </ButtonLink>
              </div>
              <p className="text-xs text-muted-foreground">
                Disconnecting deletes the stored token and revokes JobPulse&apos;s access at Google.
              </p>
            </>
          ) : (
            <>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li>Read-only scope (`gmail.readonly`) — JobPulse can never send mail.</li>
                <li>The first sync imports your last 30 days into the review queue.</li>
                <li>Anything it isn&apos;t confident about asks you rather than guessing.</li>
              </ul>
              <ButtonLink href="/api/gmail/connect">Connect Gmail</ButtonLink>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
