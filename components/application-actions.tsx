'use client'

import { useRouter } from 'next/navigation'
import { useActionState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  addNoteFormAction,
  deleteApplication,
  setStatus,
  type ActionResult,
} from '@/app/(app)/applications/actions'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

const STATUSES = [
  { value: 'SAVED', label: 'Saved' },
  { value: 'APPLIED', label: 'Applied' },
  { value: 'INTERVIEWING', label: 'Interviewing' },
  { value: 'OFFER', label: 'Offer' },
  { value: 'REJECTED', label: 'Rejected' },
] as const

export function StatusActions({ id, current }: { id: string; current: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function change(status: string) {
    startTransition(async () => {
      const formData = new FormData()
      formData.set('status', status)
      const result = await setStatus(id, formData)
      if (result.ok) {
        toast.success(`Moved to ${status.toLowerCase()}`)
        router.refresh()
      } else {
        toast.error(result.error)
      }
    })
  }

  return (
    <div className="flex flex-wrap gap-2">
      {STATUSES.map((status) => (
        <Button
          key={status.value}
          size="sm"
          variant={status.value === current ? 'default' : 'outline'}
          disabled={pending || status.value === current}
          onClick={() => change(status.value)}
        >
          {status.label}
        </Button>
      ))}
    </div>
  )
}

export function AddNoteForm({ id }: { id: string }) {
  const router = useRouter()
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    async (prev, formData) => {
      const result = await addNoteFormAction(id, prev, formData)
      if (result.ok) router.refresh()
      return result
    },
    null,
  )

  return (
    <form action={formAction} className="space-y-3">
      <Textarea
        name="note"
        rows={3}
        placeholder="Recruiter said the take-home lands Monday…"
        required
        maxLength={2000}
      />
      {state && !state.ok && <p className="text-xs text-destructive">{state.error}</p>}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Adding…' : 'Add note'}
        </Button>
        <p className="text-xs text-muted-foreground">
          Adding a note counts as activity, so it resets the ghosted clock.
        </p>
      </div>
    </form>
  )
}

export function DeleteApplication({ id, company }: { id: string; company: string }) {
  const [pending, startTransition] = useTransition()

  function remove() {
    // Deletion cascades to the timeline, so a stray click is genuinely
    // destructive — confirm before doing it.
    if (!window.confirm(`Delete the ${company} application and its whole timeline?`)) return
    startTransition(async () => {
      const result = await deleteApplication(id)
      // A successful delete redirects, so reaching here means it failed.
      if (result && !result.ok) toast.error(result.error)
    })
  }

  return (
    <Button variant="ghost" size="sm" onClick={remove} disabled={pending} className="text-destructive">
      {pending ? 'Deleting…' : 'Delete application'}
    </Button>
  )
}
