import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import Link from 'next/link'

import { Toaster } from '@/components/ui/sonner'
import { db } from '@/lib/db'
import { currentUserId, isDevBypassActive } from '@/lib/session'

import './globals.css'

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'JobPulse',
  description: 'Job application tracker with Gmail auto-sync',
}

async function pendingReviewCount(userId: string | null): Promise<number> {
  if (!userId) return 0
  return db.reviewItem.count({ where: { userId, state: 'PENDING' } })
}

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const userId = await currentUserId()
  const pending = await pendingReviewCount(userId)

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {isDevBypassActive() && (
          <div className="bg-amber-500 px-4 py-1.5 text-center text-xs font-medium text-amber-950">
            Dev auth bypass active — signed in as the seed user. Impossible in production.
          </div>
        )}

        <header className="border-b">
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-6 px-6 py-4">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              JobPulse
            </Link>

            {userId && (
              <nav className="flex items-center gap-5 text-sm">
                <Link href="/applications" className="text-muted-foreground hover:text-foreground">
                  Applications
                </Link>
                <Link
                  href="/review"
                  className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
                >
                  Review
                  {pending > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-amber-950">
                      {pending}
                    </span>
                  )}
                </Link>
                <Link
                  href="/settings/gmail"
                  className="text-muted-foreground hover:text-foreground"
                >
                  Gmail
                </Link>
              </nav>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">{children}</main>
        <Toaster />
      </body>
    </html>
  )
}
