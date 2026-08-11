import Link from 'next/link'
import { notFound } from 'next/navigation'

import { updateFormAction } from '@/app/(app)/applications/actions'
import { ApplicationForm } from '@/components/application-form'
import { getApplication } from '@/lib/applications'
import { requireUserId } from '@/lib/session'

/** <input type="date"> requires yyyy-mm-dd. */
function toDateInput(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : ''
}

export default async function EditApplicationPage({
  params,
}: PageProps<'/applications/[id]/edit'>) {
  const userId = await requireUserId()
  const { id } = await params

  const application = await getApplication(userId, id)
  if (!application) notFound()

  const boundAction = updateFormAction.bind(null, application.id)

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        href={`/applications/${application.id}`}
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Back to {application.company}
      </Link>

      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Edit application</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Changing the status here marks it as your decision, which raises the confidence the
        auto-sync needs before it will change this application again.
      </p>

      <ApplicationForm
        action={boundAction}
        submitLabel="Save changes"
        cancelHref={`/applications/${application.id}`}
        defaults={{
          company: application.company,
          title: application.title,
          url: application.url ?? '',
          status: application.status,
          appliedAt: toDateInput(application.appliedAt),
          locationType: application.locationType ?? '',
          salaryMin: application.salaryMin?.toString() ?? '',
          salaryMax: application.salaryMax?.toString() ?? '',
          salaryCurrency: application.salaryCurrency ?? '',
          notes: application.notes ?? '',
          cvVersion: application.cvVersion ?? '',
        }}
      />
    </div>
  )
}
