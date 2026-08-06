import { redirect } from 'next/navigation'

import { auth } from '@/auth'
import { db } from '@/lib/db'

const SEED_EMAIL = 'seed@jobpulse.local'

/**
 * Development-only sign-in bypass.
 *
 * Requires BOTH a non-production NODE_ENV and an explicit DEV_AUTH_BYPASS=1, so
 * it cannot be reached by setting one variable by accident, and the branch is
 * dead code in a production build.
 *
 * It exists because the app's real auth is Google OAuth, which needs a Google
 * Cloud project — this lets the UI be built and verified against seeded data
 * before those credentials exist. The alternative would have been switching the
 * whole app to JWT sessions to accommodate a fake credentials provider, which
 * would have compromised the real design for the sake of local convenience.
 */
function devBypassEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH_BYPASS === '1'
}

export async function currentUserId(): Promise<string | null> {
  if (devBypassEnabled()) {
    const user = await db.user.findUnique({
      where: { email: SEED_EMAIL },
      select: { id: true },
    })
    return user?.id ?? null
  }

  const session = await auth()
  return session?.user?.id ?? null
}

/** For server components: redirect to sign-in rather than throwing. */
export async function requireUserId(): Promise<string> {
  const userId = await currentUserId()
  if (!userId) redirect('/signin')
  return userId
}

/** For server actions: throw, so the mutation cannot proceed unauthenticated. */
export async function requireUserIdOrThrow(): Promise<string> {
  const userId = await currentUserId()
  if (!userId) throw new Error('UNAUTHENTICATED')
  return userId
}

export function isDevBypassActive(): boolean {
  return devBypassEnabled()
}
