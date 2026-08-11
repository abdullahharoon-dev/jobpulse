'use client'

import { useActionState } from 'react'

import type { ActionResult } from '@/app/(app)/applications/actions'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/button-link'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

type FormAction = (prev: ActionResult | null, formData: FormData) => Promise<ActionResult>

export type ApplicationFormValues = {
  company: string
  title: string
  url: string
  status: string
  appliedAt: string
  locationType: string
  salaryMin: string
  salaryMax: string
  salaryCurrency: string
  notes: string
  cvVersion: string
}

const EMPTY: ApplicationFormValues = {
  company: '',
  title: '',
  url: '',
  status: 'SAVED',
  appliedAt: '',
  locationType: '',
  salaryMin: '',
  salaryMax: '',
  salaryCurrency: 'USD',
  notes: '',
  cvVersion: '',
}

function FieldError({ errors }: { errors?: string[] }) {
  if (!errors?.length) return null
  return <p className="mt-1 text-xs text-destructive">{errors[0]}</p>
}

export function ApplicationForm({
  action,
  defaults,
  submitLabel,
  cancelHref,
}: {
  action: FormAction
  defaults?: Partial<ApplicationFormValues>
  submitLabel: string
  cancelHref: string
}) {
  const [state, formAction, pending] = useActionState(action, null)
  const values = { ...EMPTY, ...defaults }
  const fieldErrors = state && !state.ok ? state.fieldErrors : undefined

  return (
    <form action={formAction} className="mt-8 space-y-6">
      {state && !state.ok && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {state.error}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="company">Company *</Label>
          <Input id="company" name="company" defaultValue={values.company} required />
          <FieldError errors={fieldErrors?.company} />
        </div>
        <div>
          <Label htmlFor="title">Job title *</Label>
          <Input id="title" name="title" defaultValue={values.title} required />
          <FieldError errors={fieldErrors?.title} />
        </div>
      </div>

      <div>
        <Label htmlFor="url">Job posting URL</Label>
        <Input
          id="url"
          name="url"
          type="url"
          placeholder="https://…"
          defaultValue={values.url}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Used as a matching signal — mail from the same domain is linked to this application.
        </p>
        <FieldError errors={fieldErrors?.url} />
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <div>
          <Label htmlFor="status">Status</Label>
          {/* Native select: the value must be present in FormData, and a plain
              select avoids shipping a controlled component for one field. */}
          <select
            id="status"
            name="status"
            defaultValue={values.status}
            className="mt-1 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs"
          >
            <option value="SAVED">Saved</option>
            <option value="APPLIED">Applied</option>
            <option value="INTERVIEWING">Interviewing</option>
            <option value="OFFER">Offer</option>
            <option value="REJECTED">Rejected</option>
          </select>
          <FieldError errors={fieldErrors?.status} />
        </div>
        <div>
          <Label htmlFor="appliedAt">Date applied</Label>
          <Input id="appliedAt" name="appliedAt" type="date" defaultValue={values.appliedAt} />
          <FieldError errors={fieldErrors?.appliedAt} />
        </div>
        <div>
          <Label htmlFor="locationType">Location</Label>
          <select
            id="locationType"
            name="locationType"
            defaultValue={values.locationType}
            className="mt-1 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs"
          >
            <option value="">Not set</option>
            <option value="REMOTE">Remote</option>
            <option value="HYBRID">Hybrid</option>
            <option value="ONSITE">On-site</option>
          </select>
          <FieldError errors={fieldErrors?.locationType} />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <div>
          <Label htmlFor="salaryMin">Salary from</Label>
          <Input
            id="salaryMin"
            name="salaryMin"
            type="number"
            min={0}
            defaultValue={values.salaryMin}
          />
          <FieldError errors={fieldErrors?.salaryMin} />
        </div>
        <div>
          <Label htmlFor="salaryMax">Salary to</Label>
          <Input
            id="salaryMax"
            name="salaryMax"
            type="number"
            min={0}
            defaultValue={values.salaryMax}
          />
          <FieldError errors={fieldErrors?.salaryMax} />
        </div>
        <div>
          <Label htmlFor="salaryCurrency">Currency</Label>
          <Input
            id="salaryCurrency"
            name="salaryCurrency"
            maxLength={8}
            defaultValue={values.salaryCurrency}
          />
          <FieldError errors={fieldErrors?.salaryCurrency} />
        </div>
      </div>

      <div>
        <Label htmlFor="cvVersion">CV version</Label>
        <Input
          id="cvVersion"
          name="cvVersion"
          placeholder="frontend-v3"
          defaultValue={values.cvVersion}
        />
        <FieldError errors={fieldErrors?.cvVersion} />
      </div>

      <div>
        <Label htmlFor="notes">Notes</Label>
        <Textarea id="notes" name="notes" rows={4} defaultValue={values.notes} />
        <FieldError errors={fieldErrors?.notes} />
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : submitLabel}
        </Button>
        <ButtonLink href={cancelHref} variant="ghost">
          Cancel
        </ButtonLink>
      </div>
    </form>
  )
}
