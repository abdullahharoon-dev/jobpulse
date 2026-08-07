import { google, type gmail_v1 } from 'googleapis'

import { decrypt } from '@/lib/crypto'
import type { GmailConnectionModel } from '@/generated/prisma/models'

/**
 * Build an authorised Gmail client from a stored connection.
 *
 * The refresh token is decrypted here and handed straight to the Google client,
 * which exchanges it for a short-lived access token itself. It is never logged,
 * never returned, and never leaves this call.
 */

export class GmailAuthError extends Error {
  constructor(
    message: string,
    /** True when the user must reconnect — no amount of retrying will help. */
    public readonly requiresReconnect: boolean,
  ) {
    super(message)
    this.name = 'GmailAuthError'
  }
}

export type GmailClient = gmail_v1.Gmail

export function gmailClientFor(connection: GmailConnectionModel): GmailClient {
  const clientId = process.env.AUTH_GOOGLE_ID
  const clientSecret = process.env.AUTH_GOOGLE_SECRET
  if (!clientId || !clientSecret) {
    throw new GmailAuthError('AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET must be set', false)
  }

  let refreshToken: string
  try {
    refreshToken = decrypt({
      ciphertext: connection.refreshTokenCiphertext,
      iv: connection.refreshTokenIv,
      authTag: connection.refreshTokenAuthTag,
    })
  } catch {
    // Almost always a rotated TOKEN_ENCRYPTION_KEY. Unrecoverable by retrying —
    // the user has to grant access again.
    throw new GmailAuthError(
      'The stored Gmail token could not be decrypted. Please disconnect and reconnect Gmail.',
      true,
    )
  }

  const auth = new google.auth.OAuth2(clientId, clientSecret)
  auth.setCredentials({ refresh_token: refreshToken })

  return google.gmail({ version: 'v1', auth })
}

/** Google's error shape for a revoked or expired grant. */
export function isAuthRevoked(error: unknown): boolean {
  const status = (error as { status?: number; code?: number } | null)?.status ??
    (error as { code?: number } | null)?.code
  if (status === 401) return true

  const message = error instanceof Error ? error.message : String(error)
  return /invalid_grant|token has been (expired|revoked)|unauthorized/i.test(message)
}

/** Gmail returns 404 or 410 when a historyId has aged out of its ~1 week window. */
export function isHistoryExpired(error: unknown): boolean {
  const status = (error as { status?: number; code?: number } | null)?.status ??
    (error as { code?: number } | null)?.code
  return status === 404 || status === 410
}
