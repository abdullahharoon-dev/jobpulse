import Link from 'next/link'

import { StatusBadge } from '@/components/status-badge'
import { ButtonLink } from '@/components/ui/button-link'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { STATUS_LABELS, STATUS_ORDER, countByDisplayStatus, relativeDays } from '@/lib/application-display'
import { listApplications } from '@/lib/applications'
import { requireUserId } from '@/lib/session'

const LOCATION_LABELS = { REMOTE: 'Remote', HYBRID: 'Hybrid', ONSITE: 'On-site' } as const

export default async function ApplicationsPage() {
  const userId = await requireUserId()
  const applications = await listApplications(userId)
  const counts = countByDisplayStatus(applications)

  return (
    <div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Applications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {applications.length === 0
              ? 'Nothing tracked yet.'
              : `${applications.length} tracked, newest activity first.`}
          </p>
        </div>
        <ButtonLink href="/applications/new">Add application</ButtonLink>
      </div>

      {applications.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {STATUS_ORDER.filter((status) => counts[status] > 0).map((status) => (
            <div
              key={status}
              className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground"
            >
              <span className="font-medium text-foreground">{counts[status]}</span>{' '}
              {STATUS_LABELS[status].toLowerCase()}
            </div>
          ))}
        </div>
      )}

      {applications.length === 0 ? (
        <div className="mt-10 rounded-lg border border-dashed p-12 text-center">
          <h2 className="text-lg font-medium">No applications yet</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            Add one by hand to get started, or connect Gmail and let the last 30 days of mail
            populate your list for you.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <ButtonLink href="/applications/new">Add application</ButtonLink>
            <ButtonLink href="/settings/gmail" variant="outline">
              Connect Gmail
            </ButtonLink>
          </div>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Where</TableHead>
                <TableHead className="text-right">Last activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {applications.map((application) => (
                <TableRow key={application.id} className="group">
                  <TableCell className="font-medium">
                    <Link
                      href={`/applications/${application.id}`}
                      className="underline-offset-4 group-hover:underline"
                    >
                      {application.company}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{application.title}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={application.display} />
                      {application.statusSource === 'EMAIL' && (
                        <span
                          title="Set automatically from an email"
                          className="text-xs text-muted-foreground"
                        >
                          auto
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {application.locationType ? LOCATION_LABELS[application.locationType] : '—'}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {relativeDays(application.lastActivityAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
