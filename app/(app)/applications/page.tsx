import Link from 'next/link'

import { StatusBadge } from '@/components/status-badge'
import { ButtonLink } from '@/components/ui/button-link'
import {
  LOCATION_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  companyInitials,
  countByDisplayStatus,
  relativeDays,
  statusOrigin,
} from '@/lib/application-display'
import { listApplications } from '@/lib/applications'
import { GHOSTED_AFTER_DAYS } from '@/lib/ghosted'
import { requireUserId } from '@/lib/session'

/**
 * The board. Styled to match the preview on the marketing page, and sharing the
 * same StatusBadge, so what a visitor was shown is what they actually get.
 */
export default async function ApplicationsPage() {
  const userId = await requireUserId()
  const applications = await listApplications(userId)
  const counts = countByDisplayStatus(applications)

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl font-bold tracking-[-0.015em]">Applications</h1>
          <p className="mt-1.5 text-muted-foreground">
            {applications.length === 0
              ? 'Nothing tracked yet.'
              : `${applications.length} tracked, newest activity first.`}
          </p>
        </div>
        <ButtonLink href="/applications/new">Add application</ButtonLink>
      </div>

      {applications.length === 0 ? (
        <div className="mt-10 rounded-[18px] border border-dashed border-input bg-card p-14 text-center">
          <h2 className="font-heading text-xl font-bold">No applications yet</h2>
          <p className="mx-auto mt-2.5 max-w-sm text-muted-foreground text-pretty">
            Add one by hand to get started, or connect Gmail and let the last 30 days of mail
            populate your list for you.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <ButtonLink href="/applications/new">Add application</ButtonLink>
            <ButtonLink href="/settings/gmail" variant="outline">
              Connect Gmail
            </ButtonLink>
          </div>
        </div>
      ) : (
        <div className="mt-8 overflow-hidden rounded-[18px] border border-border bg-card shadow-[0_28px_64px_oklch(20%_0.02_255/0.06),0_8px_20px_oklch(20%_0.02_255/0.03)]">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-4.5">
            <span className="mr-1 font-heading text-[19px] font-bold">All applications</span>
            {STATUS_ORDER.filter((status) => counts[status] > 0).map((status) => (
              <span
                key={status}
                className="rounded-full bg-jp-surface-alt px-3 py-1 text-[13px] font-medium text-muted-foreground"
              >
                <span className="font-semibold text-foreground">{counts[status]}</span>{' '}
                {STATUS_LABELS[status].toLowerCase()}
              </span>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-jp-surface-alt text-xs font-semibold tracking-[0.04em] text-muted-foreground">
                  <th className="px-6 py-3 font-semibold">COMPANY</th>
                  <th className="px-6 py-3 font-semibold">ROLE</th>
                  <th className="px-6 py-3 font-semibold">STATUS</th>
                  <th className="px-6 py-3 font-semibold">WHERE</th>
                  <th className="px-6 py-3 font-semibold">LAST ACTIVITY</th>
                  <th className="px-6 py-3 font-semibold">SOURCE</th>
                </tr>
              </thead>
              <tbody>
                {applications.map((application) => {
                  const origin = statusOrigin(application)
                  const ghosted = application.display === 'GHOSTED'

                  return (
                    <tr
                      key={application.id}
                      className="group border-b border-jp-hairline last:border-b-0 hover:bg-jp-surface-alt"
                    >
                      <td className="px-6 py-4">
                        <Link
                          href={`/applications/${application.id}`}
                          className="flex items-center gap-3"
                        >
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-accent text-xs font-bold text-accent-foreground">
                            {companyInitials(application.company)}
                          </span>
                          <span className="font-semibold underline-offset-4 group-hover:underline">
                            {application.company}
                          </span>
                        </Link>
                      </td>
                      <td className="px-6 py-4 text-muted-foreground">{application.title}</td>
                      <td className="px-6 py-4">
                        <StatusBadge status={application.display} />
                      </td>
                      <td className="px-6 py-4 text-[15px] text-muted-foreground">
                        {application.locationType
                          ? LOCATION_LABELS[application.locationType]
                          : '—'}
                      </td>
                      <td
                        className={
                          ghosted
                            ? 'px-6 py-4 text-[15px] text-status-ghosted-fg'
                            : 'px-6 py-4 text-[15px] text-muted-foreground'
                        }
                      >
                        {ghosted
                          ? `${GHOSTED_AFTER_DAYS}d+ silent`
                          : relativeDays(application.lastActivityAt)}
                      </td>
                      <td className="px-6 py-4 font-mono text-[13px] text-muted-foreground">
                        {origin}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center gap-3 bg-accent px-6 py-3.5 text-sm font-medium text-accent-foreground">
            <span className="size-1.75 shrink-0 rounded-full bg-jp-accent" />
            Ghosted is calculated from silence past {GHOSTED_AFTER_DAYS} days — never stored, and it
            clears itself the moment a reply lands.
          </div>
        </div>
      )}
    </div>
  )
}
