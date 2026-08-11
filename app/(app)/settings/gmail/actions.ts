'use server'

import { revalidatePath } from 'next/cache'

import { decrypt } from '@/lib/crypto'
import { db } from '@/lib/db'
import { revokeToken } from '@/lib/gmail/oauth'
import { requireUserIdOrThrow } from '@/lib/session'

export type DisconnectResult = {
  ok: boolean
  /** True when the grant was also revoked at Google, not just deleted locally. */
  revokedAtGoogle: boolean
  message: string
}

/**
 * Disconnect Gmail.
 *
 * Order matters. The local row is deleted LAST, so a crash mid-way leaves the
 * connection intact and retryable rather than orphaning a live Google grant with
 * no record of it on our side.
 *
 * Revocation at Google is best-effort: if it fails, the local disconnect still
 * proceeds. The alternative — refusing to disconnect because Google is
 * unreachable — would trap the user in a connection they have asked to end.
 */
export async function disconnectGmail(): Promise<DisconnectResult> {
  const userId = await requireUserIdOrThrow()

  const connection = await db.gmailConnection.findUnique({ where: { userId } })
  if (!connection) {
    return { ok: true, revokedAtGoogle: false, message: 'Gmail was not connected.' }
  }

  let revokedAtGoogle = false
  let revokeNote = ''

  try {
    const refreshToken = decrypt({
      ciphertext: connection.refreshTokenCiphertext,
      iv: connection.refreshTokenIv,
      authTag: connection.refreshTokenAuthTag,
    })
    const result = await revokeToken(refreshToken)
    revokedAtGoogle = result.revoked
    if (!result.revoked) {
      revokeNote =
        ' The token could not be revoked at Google — remove JobPulse from your Google account permissions to be certain.'
    }
  } catch {
    // An undecryptable token (usually a rotated TOKEN_ENCRYPTION_KEY) cannot be
    // revoked. Deleting it locally is still the right move.
    revokeNote =
      ' The stored token could not be read, so it was not revoked at Google — remove JobPulse from your Google account permissions to be certain.'
  }

  // Deleting the row deletes the only copy of the token we hold.
  await db.gmailConnection.delete({ where: { userId } })

  // Pending review items reference emails from a mailbox we can no longer read,
  // so leaving them would mean asking the user to confirm things they can no
  // longer verify.
  await db.reviewItem.deleteMany({ where: { userId, state: 'PENDING' } })

  revalidatePath('/settings/gmail')
  revalidatePath('/review')

  return {
    ok: true,
    revokedAtGoogle,
    message: `Gmail disconnected and the stored token deleted.${revokeNote}`,
  }
}
