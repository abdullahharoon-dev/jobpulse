import { createFormAction } from '@/app/(app)/applications/actions'
import { ApplicationForm } from '@/components/application-form'
import { requireUserId } from '@/lib/session'

export default async function NewApplicationPage() {
  await requireUserId()

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Add application</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Only company and job title are required — fill in the rest whenever you have it.
      </p>

      <ApplicationForm
        action={createFormAction}
        submitLabel="Add application"
        cancelHref="/applications"
      />
    </div>
  )
}
