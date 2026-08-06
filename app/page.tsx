import Link from 'next/link'
import { redirect } from 'next/navigation'

import { ButtonLink } from '@/components/ui/button-link'
import { currentUserId } from '@/lib/session'

export default async function HomePage() {
  const userId = await currentUserId()
  if (userId) redirect('/applications')

  return (
    <div className="mx-auto max-w-2xl py-16">
      <h1 className="text-4xl font-semibold tracking-tight">
        Stop updating your job tracker by hand.
      </h1>
      <p className="mt-5 text-lg text-muted-foreground">
        JobPulse reads your Gmail, works out which emails are about which application, and moves
        them along for you — confirmations, interview invites, rejections, offers.
      </p>

      <ul className="mt-8 space-y-3 text-sm text-muted-foreground">
        <li>Read-only access. Message bodies are never stored.</li>
        <li>Anything it isn&apos;t sure about goes to a review queue instead of guessing.</li>
        <li>Disconnect any time — that deletes the token and revokes the grant.</li>
      </ul>

      <div className="mt-10 flex items-center gap-5">
        <ButtonLink href="/signin" size="lg">
          Sign in with Google
        </ButtonLink>
        <Link href="/privacy" className="text-sm text-muted-foreground hover:text-foreground">
          How your data is handled
        </Link>
      </div>
    </div>
  )
}
