'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { dismissAllPending } from '@/app/(app)/review/actions'
import { Button } from '@/components/ui/button'

export function DismissAll({ count }: { count: number }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function dismissAll() {
    // Bulk-clearing a first import is easy to fire by accident and tedious to
    // undo, so it confirms.
    if (!window.confirm(`Dismiss all ${count} items? Your applications are not affected.`)) return

    startTransition(async () => {
      const result = await dismissAllPending()
      if (result.ok) {
        toast.success(result.message)
        router.refresh()
      } else {
        toast.error(result.error)
      }
    })
  }

  return (
    <Button variant="ghost" size="sm" disabled={pending} onClick={dismissAll}>
      {pending ? 'Dismissing…' : 'Dismiss all'}
    </Button>
  )
}
