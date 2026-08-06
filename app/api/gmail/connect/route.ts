import { randomBytes } from 'node:crypto'

import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import {
  GOOGLE_SETUP_MESSAGE,
  OAUTH_STATE_COOKIE,
  buildConsentUrl,
  isGoogleOAuthConfigured,
} from '@/lib/gmail/oauth'
import { currentUserId } from '@/lib/session'

/**
 * Start the Gmail consent grant.
 *
 * A GET is acceptable here because it is a redirect to Google and changes
 * nothing on our side; the CSRF protection that matters is on the callback,
 * which is where a token would actually be stored.
 */
export async function GET(request: NextRequest) {
  const userId = await currentUserId()
  if (!userId) {
    return NextResponse.redirect(new URL('/signin', request.nextUrl.origin))
  }

  // Fail here rather than sending Google an empty client_id, which produces an
  // "Error 400: invalid_request" page that names no variable.
  if (!isGoogleOAuthConfigured()) {
    const settings = new URL('/settings/gmail', request.nextUrl.origin)
    settings.searchParams.set('error', GOOGLE_SETUP_MESSAGE)
    return NextResponse.redirect(settings)
  }

  // Random state, echoed back by Google and compared in the callback, so an
  // attacker cannot trick a signed-in user into attaching *their* mailbox.
  const state = randomBytes(32).toString('base64url')

  const jar = await cookies()
  jar.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax', // must survive the top-level redirect back from Google
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 600, // ten minutes is ample for a consent screen
  })

  return NextResponse.redirect(buildConsentUrl(request.nextUrl.origin, state))
}
