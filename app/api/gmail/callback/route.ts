import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import { encrypt, safeCompare } from '@/lib/crypto'
import { db } from '@/lib/db'
import { OAUTH_STATE_COOKIE, exchangeCode } from '@/lib/gmail/oauth'
import { currentUserId } from '@/lib/session'

function settingsUrl(origin: string, params: Record<string, string>): URL {
  const url = new URL('/settings/gmail', origin)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url
}

/**
 * Finish the Gmail consent grant.
 *
 * Every failure path redirects back to the settings page with a message rather
 * than rendering a raw error: the user arrives here from Google, so an unstyled
 * stack trace would be the whole experience of "connecting Gmail failed".
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin
  const jar = await cookies()

  // Clear the state cookie on every outcome — it is single-use.
  const storedState = jar.get(OAUTH_STATE_COOKIE)?.value
  jar.delete(OAUTH_STATE_COOKIE)

  const userId = await currentUserId()
  if (!userId) return NextResponse.redirect(new URL('/signin', origin))

  // The user declined, or Google rejected the request.
  const oauthError = request.nextUrl.searchParams.get('error')
  if (oauthError) {
    return NextResponse.redirect(
      settingsUrl(origin, {
        error:
          oauthError === 'access_denied'
            ? 'Gmail access was not granted. Nothing has been connected.'
            : `Google returned an error: ${oauthError}`,
      }),
    )
  }

  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')

  if (!code || !state) {
    return NextResponse.redirect(
      settingsUrl(origin, { error: 'Google’s response was incomplete. Please try again.' }),
    )
  }

  // Constant-time comparison, and a missing cookie is a failure rather than a
  // skipped check.
  if (!storedState || !safeCompare(storedState, state)) {
    return NextResponse.redirect(
      settingsUrl(origin, {
        error: 'That connection attempt could not be verified. Please start again.',
      }),
    )
  }

  try {
    const grant = await exchangeCode(origin, code)
    const encrypted = encrypt(grant.refreshToken)

    await db.gmailConnection.upsert({
      where: { userId },
      create: {
        userId,
        email: grant.email,
        refreshTokenCiphertext: encrypted.ciphertext,
        refreshTokenIv: encrypted.iv,
        refreshTokenAuthTag: encrypted.authTag,
        status: 'ACTIVE',
      },
      update: {
        email: grant.email,
        refreshTokenCiphertext: encrypted.ciphertext,
        refreshTokenIv: encrypted.iv,
        refreshTokenAuthTag: encrypted.authTag,
        status: 'ACTIVE',
        lastSyncError: null,
        // Reconnecting restarts from scratch: the old cursor may be expired, and
        // clearing backfillCompletedAt means the next sync re-imports the last 30
        // days into the review queue rather than silently applying changes.
        historyId: null,
        backfillCompletedAt: null,
      },
    })

    return NextResponse.redirect(
      settingsUrl(origin, {
        connected: grant.email,
      }),
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.redirect(settingsUrl(origin, { error: message }))
  }
}
