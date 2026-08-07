import 'dotenv/config'

import { buildConsentUrl, gmailRedirectUri, isGoogleOAuthConfigured } from '../lib/gmail/oauth'

/**
 * Diagnose the Google OAuth setup without opening a browser.
 *
 *   npm run check:google
 *
 * Exists because a misconfigured client fails at Google's end with "Error 400:
 * invalid_request — Missing required parameter: client_id", which names neither
 * the variable nor the parameter you actually got wrong. This prints the request
 * the app would send, so the mistake is visible locally.
 *
 * Secrets are never printed; the client id is redacted to its recognisable parts.
 */

const ORIGIN = process.argv[2] ?? 'http://localhost:3000'

function line(label: string, value: string) {
  console.log(`  ${label.padEnd(24)}${value}`)
}

console.log('\nGoogle OAuth check\n')

if (!isGoogleOAuthConfigured()) {
  console.log('  AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET are not both set in .env.')
  console.log('  Create a Web application OAuth client at:')
  console.log('    https://console.cloud.google.com/apis/credentials\n')
  process.exit(1)
}

const url = new URL(buildConsentUrl(ORIGIN, 'diagnostic-state'))
const clientId = url.searchParams.get('client_id') ?? ''
const problems: string[] = []

line('endpoint', url.host + url.pathname)
line('client_id', `${clientId.slice(0, 6)}…${clientId.slice(-28)}`)
if (!clientId.endsWith('.apps.googleusercontent.com')) {
  problems.push('client_id does not look like a Google client id')
}

const secret = process.env.AUTH_GOOGLE_SECRET ?? ''
line('client_secret', secret.startsWith('GOCSPX-') ? 'GOCSPX-… (expected prefix)' : 'unexpected prefix')
if (!secret.startsWith('GOCSPX-')) {
  problems.push('client_secret does not start with GOCSPX- — you may have copied the wrong field')
}

console.log()
line('redirect_uri', url.searchParams.get('redirect_uri') ?? '(none)')
line('scope', url.searchParams.get('scope') ?? '(none)')

const accessType = url.searchParams.get('access_type')
line('access_type', `${accessType}  ${accessType === 'offline' ? '(ok)' : '(must be offline)'}`)
if (accessType !== 'offline') problems.push('access_type must be offline, or no refresh token is issued')

const prompt = url.searchParams.get('prompt')
line('prompt', `${prompt}   ${prompt === 'consent' ? '(ok)' : '(must be consent)'}`)
if (prompt !== 'consent') {
  problems.push('prompt must be consent, or a reconnecting user gets no refresh token')
}

line('state round-trips', String(url.searchParams.get('state') === 'diagnostic-state'))

console.log('\n  Register BOTH of these as redirect URIs in Google Cloud:')
console.log(`    ${new URL('/api/auth/callback/google', ORIGIN).toString()}`)
console.log(`    ${gmailRedirectUri(ORIGIN)}`)

if (problems.length > 0) {
  console.log('\n  Problems:')
  for (const problem of problems) console.log(`    - ${problem}`)
  console.log()
  process.exit(1)
}

console.log('\n  Configuration looks correct.\n')
