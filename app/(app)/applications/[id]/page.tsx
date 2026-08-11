import Link from 'next/link'
import { notFound } from 'next/navigation'

import {
  AddNoteForm,
  DeleteApplication,
  StatusActions,
} from '@/components/application-actions'
import { StatusBadge } from '@/components/status-badge'
import { Timeline } from '@/components/timeline'
import { ButtonLink } from '@/components/ui/button-link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { LOCATION_LABELS, formatSalary, relativeDays } from '@/lib/application-display'
import { getApplication } from '@/lib/applications'
import { displayStatus, GHOSTED_AFTER_DAYS, isGhosted } from '@/lib/ghosted'
import { requireUserId } from '@/lib/session'

// LOCATION_LABELS comes from lib/application-display.ts — it was duplicated here,
// which is exactly how two copies of a label drift apart.

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
  )
}

export default async function ApplicationDetailPage({
  params,
}: PageProps<'/applications/[id]'>) {
  const userId = await requireUserId()
  const { id } = await params

  const application = await getApplication(userId, id)
  if (!application) notFound()

  const display = displayStatus(application)
  const ghosted = isGhosted(application)
  const salary = formatSalary(
    application.salaryMin,
    application.salaryMax,
    application.salaryCurrency,
  )

  return (
    <div>
      <Link
        href="/applications"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← All applications
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{application.company}</h1>
            <StatusBadge status={display} />
            {application.statusSource === 'EMAIL' && (
              <span className="text-xs text-muted-foreground">set automatically from an email</span>
            )}
          </div>
          <p className="mt-1 text-muted-foreground">{application.title}</p>
        </div>

        <div className="flex items-center gap-2">
          <ButtonLink
            href={`/applications/${application.id}/edit`}
            variant="outline"
            size="sm"
          >
            Edit
          </ButtonLink>
          <DeleteApplication id={application.id} company={application.company} />
        </div>
      </div>

      {ghosted && (
        <div className="mt-5 rounded-md border border-dashed bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          No activity for {relativeDays(application.lastActivityAt).replace(' ago', '')} — showing as
          ghosted after {GHOSTED_AFTER_DAYS} days of silence. This is calculated, not stored: if a
          reply arrives, it clears itself.
        </div>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-8">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Move status</CardTitle>
            </CardHeader>
            <CardContent>
              <StatusActions id={application.id} current={application.status} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add a note</CardTitle>
            </CardHeader>
            <CardContent>
              <AddNoteForm id={application.id} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Timeline
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  {application.timelineEvents.length} entries
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Timeline events={application.timelineEvents} />
            </CardContent>
          </Card>
        </div>

        <aside>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-4">
                <Field label="Applied">
                  {application.appliedAt
                    ? application.appliedAt.toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Not applied yet'}
                </Field>

                <Field label="Last activity">{relativeDays(application.lastActivityAt)}</Field>

                <Field label="Location">
                  {application.locationType ? LOCATION_LABELS[application.locationType] : '—'}
                </Field>

                <Field label="Salary">{salary ?? '—'}</Field>

                <Field label="CV version">{application.cvVersion ?? '—'}</Field>

                <Field label="Posting">
                  {application.url ? (
                    <a
                      href={application.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="break-all text-sm underline underline-offset-4"
                    >
                      {new URL(application.url).hostname}
                    </a>
                  ) : (
                    '—'
                  )}
                </Field>

                {application.notes && (
                  <>
                    <Separator />
                    <Field label="Notes">
                      <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                        {application.notes}
                      </p>
                    </Field>
                  </>
                )}
              </dl>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  )
}
