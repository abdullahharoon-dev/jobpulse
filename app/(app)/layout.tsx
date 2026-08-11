import Link from 'next/link'

import { db } from '@/lib/db'
import { currentUserId } from '@/lib/session'

/**
 * Chrome for the signed-in application: header, nav, centred container.
 *
 * A route group rather than the root layout, so the marketing page at / can run
 * full-bleed without fighting a max-width wrapper. Route groups do not appear in
 * URLs, so /applications is still /applications.
 */
async function pendingReviewCount(userId: string | null): Promise<number> {
  if (!userId) return 0
  return db.reviewItem.count({ where: { userId, state: 'PENDING' } })
}

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const userId = await currentUserId()
  const pending = await pendingReviewCount(userId)

  return (
    <>
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-6 px-6 py-3.5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex size-[22px] items-center justify-center rounded-md bg-primary">
              <span className="size-2 rounded-full bg-jp-accent" />
            </span>
            <span className="font-heading text-xl font-bold tracking-tight">JobPulse</span>
          </Link>

          {userId && (
            <nav className="flex items-center gap-7 text-[15px] font-medium">
              <Link href="/applications" className="text-muted-foreground hover:text-foreground">
                Applications
              </Link>
              <Link
                href="/review"
                className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
              >
                Review
                {pending > 0 && (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-jp-accent px-1.5 text-xs font-semibold text-jp-accent-ink">
                    {pending}
                  </span>
                )}
              </Link>
              <Link href="/settings/gmail" className="text-muted-foreground hover:text-foreground">
                Gmail
              </Link>
            </nav>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">{children}</main>
    </>
  )
}
