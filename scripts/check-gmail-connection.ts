import 'dotenv/config'

import { PrismaPg } from '@prisma/adapter-pg'

import { PrismaClient } from '../generated/prisma/client'
import { decrypt } from '../lib/crypto'

/**
 * Verify a stored Gmail connection without revealing the token.
 *
 *   npm run check:gmail
 *
 * Confirms the refresh token round-trips through AES-256-GCM, and reports what
 * the next sync will do. Prints no secret material: only shapes, lengths and
 * booleans.
 */

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
})

function line(label: string, value: string) {
  console.log(`  ${label.padEnd(28)}${value}`)
}

async function main() {
  const connections = await db.gmailConnection.findMany({
    include: { user: { select: { email: true } } },
  })

  console.log(`\nGmail connections: ${connections.length}\n`)
  if (connections.length === 0) {
    console.log('  None stored. Connect from /settings/gmail.\n')
    return
  }

  for (const connection of connections) {
    console.log(`  ── ${connection.email} (app user: ${connection.user.email})`)
    line('status', connection.status)

    // The three columns exist separately so a partial write can never look like
    // a valid token — it fails the auth tag check instead.
    line(
      'stored parts',
      `ciphertext ${connection.refreshTokenCiphertext.length}b · iv ${connection.refreshTokenIv.length}b · tag ${connection.refreshTokenAuthTag.length}b`,
    )

    try {
      const token = decrypt({
        ciphertext: connection.refreshTokenCiphertext,
        iv: connection.refreshTokenIv,
        authTag: connection.refreshTokenAuthTag,
      })
      line('decrypts', 'yes')
      // Google refresh tokens begin "1//". Checking the prefix proves we stored a
      // refresh token rather than an access token, without printing any of it.
      line(
        'looks like a refresh token',
        token.startsWith('1//') ? `yes (${token.length} chars)` : `NO — unexpected prefix`,
      )
    } catch {
      line('decrypts', 'NO — has TOKEN_ENCRYPTION_KEY changed? The user must reconnect.')
    }

    line('history cursor', connection.historyId ?? 'none yet')
    line('last synced', connection.lastSyncedAt?.toISOString() ?? 'never')
    line('last error', connection.lastSyncError ?? 'none')
    line(
      'first import',
      connection.backfillCompletedAt
        ? `done ${connection.backfillCompletedAt.toISOString()}`
        : 'pending',
    )

    const pending = await db.reviewItem.count({
      where: { userId: connection.userId, state: 'PENDING' },
    })
    const applications = await db.application.count({ where: { userId: connection.userId } })
    line('their applications', String(applications))
    line('waiting for review', String(pending))

    console.log()
    console.log(
      connection.backfillCompletedAt === null
        ? '  Next sync: BACKFILL — scans the last 30 days and routes EVERY result to the\n  review queue. Nothing will be created or changed automatically.'
        : '  Next sync: INCREMENTAL — reads the history cursor and may apply confident\n  changes directly.',
    )
    console.log()
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
