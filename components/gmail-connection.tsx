'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { disconnectGmail } from '@/app/(app)/settings/gmail/actions'
import { Button } from '@/components/ui/button'

export function DisconnectGmail({ email }: { email: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function disconnect() {
    const confirmed = window.confirm(
      `Disconnect ${email}?\n\nThis deletes the stored token and revokes JobPulse's access at Google. Your applications and timeline stay exactly as they are.`,
    )
    if (!confirmed) return

    startTransition(async () => {
      const result = await disconnectGmail()
      if (result.ok) {
        // Surface whether the grant was revoked at Google, not just deleted
        // locally — the user's next question is "does it still have access?"
        if (result.revokedAtGoogle) toast.success(result.message)
        else toast.warning(result.message)
        router.push('/settings/gmail?disconnected=1')
        router.refresh()
      } else {
        toast.error(result.message)
      }
    })
  }

  return (
    <Button variant="destructive" size="sm" onClick={disconnect} disabled={pending}>
      {pending ? 'Disconnecting…' : 'Disconnect Gmail'}
    </Button>
  )
}
