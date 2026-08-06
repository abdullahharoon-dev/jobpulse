import { withDisplayStatus, type ApplicationListItem } from '@/lib/application-display'
import { db } from '@/lib/db'

/**
 * Application queries.
 *
 * Server-only: this module imports lib/db.ts. Presentation helpers live in
 * lib/application-display.ts precisely so a client component can use a label
 * without dragging the Postgres driver into the browser bundle.
 */

export async function listApplications(userId: string): Promise<ApplicationListItem[]> {
  const rows = await db.application.findMany({
    where: { userId },
    orderBy: { lastActivityAt: 'desc' },
    select: {
      id: true,
      company: true,
      title: true,
      url: true,
      status: true,
      statusSource: true,
      appliedAt: true,
      lastActivityAt: true,
      locationType: true,
      cvVersion: true,
    },
  })

  // Ghosted is calculated rather than queried, so there is exactly one
  // definition of it (lib/ghosted.ts) shared by every view.
  return rows.map(withDisplayStatus)
}

export async function getApplication(userId: string, id: string) {
  // userId is part of the filter, not checked afterwards — a missing row and
  // another user's row are indistinguishable from the caller's side.
  return db.application.findFirst({
    where: { id, userId },
    include: {
      timelineEvents: { orderBy: { occurredAt: 'desc' } },
    },
  })
}

/** Lightweight list for the review queue's "link to a different application" picker. */
export async function applicationOptions(userId: string) {
  return db.application.findMany({
    where: { userId },
    orderBy: { lastActivityAt: 'desc' },
    select: { id: true, company: true, title: true },
  })
}
