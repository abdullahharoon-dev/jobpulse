import { google } from 'googleapis'

/**
 * The Gmail consent grant.
 *
 * Deliberately separate from Auth.js login. Login asks for `openid email
 * profile`; this asks for mailbox read access, at a moment the user chose. That
 * separation is also why the app uses Auth.js rather than a managed auth
 * provider: this flow needs the raw refresh token so it can be encrypted and
 * stored under our own control.
 */

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'

/** Cookie holding the CSRF state value while the user is away at Google. */
export const OAUTH_STATE_COOKIE = 'jobpulse_gmail_oauth_state'

export function gmailRedirectUri(origin: string): string {
  return new URL('/api/gmail/callback', origin).toString()
}

/**
 * Whether Google OAuth is configured at all.
 *
 * Worth checking before starting either flow. Without it, Auth.js and the Google
 * client will happily build a consent URL with an empty `client_id`, and the user
 * lands on Google's "Error 400: invalid_request — Missing required parameter:
 * client_id" page, which says nothing about which variable to set. Failing here
 * with a real message is far cheaper to debug.
 */
export function isGoogleOAuthConfigured(): boolean {
  return Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET)
}

export const GOOGLE_SETUP_MESSAGE =
  'Google sign-in is not configured yet. Set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET in .env from a Google Cloud OAuth client, then restart the dev server.'

function credentials() {
  const clientId = process.env.AUTH_GOOGLE_ID
  const clientSecret = process.env.AUTH_GOOGLE_SECRET
  if (!clientId || !clientSecret) {
    throw new Error(GOOGLE_SETUP_MESSAGE)
  }
  return { clientId, clientSecret }
}

export function oauthClient(origin: string) {
  const { clientId, clientSecret } = credentials()
  return new google.auth.OAuth2(clientId, clientSecret, gmailRedirectUri(origin))
}

/**
 * Build the Google consent URL.
 *
 * Two parameters here are load-bearing and easy to get wrong:
 *
 *   access_type: 'offline' — without it Google returns only a short-lived access
 *   token, so background sync dies within the hour and never recovers.
 *
 *   prompt: 'consent' — Google issues a refresh token only on a user's FIRST
 *   authorization for an app. Without forcing the consent screen, a user who
 *   disconnects and reconnects gets an access token with NO refresh token, and
 *   sync fails silently an hour later. Forcing consent costs one extra screen
 *   and removes an entire class of un-debuggable breakage.
 */
export function buildConsentUrl(origin: string, state: string): string {
  return oauthClient(origin).generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [GMAIL_SCOPE],
    // Keeps the login scopes already granted, so this grant is additive.
    include_granted_scopes: true,
    state,
  })
}

export type GmailGrant = {
  refreshToken: string
  accessToken: string
  /** The mailbox actually granted, which need not be the login address. */
  email: string
}

/**
 * Exchange the authorization code for tokens, and find out which mailbox was
 * granted.
 *
 * The granted address is read from Gmail rather than assumed from the login
 * session: a user can pick a different Google account on the consent screen, and
 * storing the wrong address would make the settings page quietly lie about which
 * mailbox is connected.
 */
export async function exchangeCode(origin: string, code: string): Promise<GmailGrant> {
  const client = oauthClient(origin)
  const { tokens } = await client.getToken(code)

  if (!tokens.refresh_token) {
    throw new Error(
      'Google did not return a refresh token. This happens when the consent screen is skipped — the connect flow must send prompt=consent.',
    )
  }
  if (!tokens.access_token) {
    throw new Error('Google did not return an access token')
  }

  client.setCredentials(tokens)
  const gmail = google.gmail({ version: 'v1', auth: client })
  const profile = await gmail.users.getProfile({ userId: 'me' })

  const email = profile.data.emailAddress
  if (!email) throw new Error('Could not read the connected Gmail address')

  return { refreshToken: tokens.refresh_token, accessToken: tokens.access_token, email }
}

/**
 * Revoke the grant at Google.
 *
 * Deleting our row alone would leave the app listed under the user's Google
 * account permissions forever, which reads as "still has access" to anyone who
 * checks. Best-effort: a failure here must not block the local disconnect, or a
 * user could be stuck unable to disconnect at all.
 */
export async function revokeToken(refreshToken: string): Promise<{ revoked: boolean; error?: string }> {
  try {
    const { clientId, clientSecret } = credentials()
    const client = new google.auth.OAuth2(clientId, clientSecret)
    await client.revokeToken(refreshToken)
    return { revoked: true }
  } catch (error) {
    return { revoked: false, error: error instanceof Error ? error.message : String(error) }
  }
}
