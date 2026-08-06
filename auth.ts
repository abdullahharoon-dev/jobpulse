import { PrismaAdapter } from '@auth/prisma-adapter'
import NextAuth from 'next-auth'
import Google from 'next-auth/providers/google'

import { db } from '@/lib/db'

/**
 * Login-only auth.
 *
 * The Google provider here requests `openid email profile` and nothing more.
 * Gmail access is a *separate* consent grant, initiated deliberately from
 * /settings/gmail (see app/api/gmail/connect). Two reasons:
 *
 *   1. A first-time visitor should not be asked to hand over mailbox access
 *      before they have seen what the app does.
 *   2. That flow needs the raw refresh token so it can be encrypted and stored
 *      under our own control, which is exactly why this project uses Auth.js
 *      rather than a managed auth provider.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  // The Prisma 7 generated client is structurally compatible with the adapter's
  // expected shape, but nominally a different type — hence the cast.
  adapter: PrismaAdapter(db as never),
  session: { strategy: 'database' },
  pages: { signIn: '/signin' },
  providers: [
    Google({
      authorization: {
        params: {
          scope: 'openid email profile',
          // No access_type=offline here: login needs no long-lived token. The
          // Gmail grant asks for that separately.
          prompt: 'select_account',
        },
      },
    }),
  ],
  callbacks: {
    session({ session, user }) {
      if (session.user) session.user.id = user.id
      return session
    },
  },
})

/** Throwing accessor for server components and actions that require a user. */
export async function requireUser() {
  const session = await auth()
  if (!session?.user?.id) throw new Error('UNAUTHENTICATED')
  return { id: session.user.id, email: session.user.email, name: session.user.name }
}
