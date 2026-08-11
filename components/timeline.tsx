// Prisma 7 names the row type <Model>Model; a bare `TimelineEvent` is the
// delegate, not the record shape.
import type { TimelineEventModel } from '@/generated/prisma/models'
import { STATUS_LABELS } from '@/lib/application-display'

const TYPE_LABELS = {
  CREATED: 'Created',
  STATUS_CHANGE: 'Status change',
  NOTE: 'Note',
  EMAIL_MATCHED: 'Email matched',
} as const

/**
 * Dots read as a legend, so they use brand tokens rather than the stock palette:
 * indigo for a status change (the consequential entry), amber for an email the
 * pipeline matched, grey for the bookkeeping ones.
 */
const DOT_STYLES = {
  CREATED: 'bg-status-ghosted-fg',
  STATUS_CHANGE: 'bg-primary',
  NOTE: 'bg-status-ghosted-fg',
  EMAIL_MATCHED: 'bg-jp-accent',
} as const

function formatTimestamp(date: Date): string {
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * The audit trail. `source` is surfaced on every entry rather than hidden,
 * because the whole promise of auto-sync is that you can tell what the robot did
 * and disagree with it — that requires seeing which entries were its work.
 */
export function Timeline({ events }: { events: TimelineEventModel[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">No activity recorded yet.</p>
  }

  return (
    <ol className="space-y-4">
      {events.map((event) => (
        <li key={event.id} className="flex gap-3">
          <div className="mt-1.5 flex flex-col items-center">
            <span
              className={`size-2 shrink-0 rounded-full ${DOT_STYLES[event.type]}`}
              aria-hidden
            />
          </div>

          <div className="min-w-0 flex-1 pb-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-sm font-medium">{TYPE_LABELS[event.type]}</span>
              <span className="text-xs text-muted-foreground">
                {formatTimestamp(event.occurredAt)}
              </span>
              <span
                className={
                  event.source === 'EMAIL'
                    ? 'rounded bg-violet-100 px-1.5 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                    : 'rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'
                }
              >
                {event.source === 'EMAIL' ? 'from email' : 'you'}
              </span>
            </div>

            <p className="mt-0.5 text-sm text-muted-foreground">{event.description}</p>

            {event.fromStatus && event.toStatus && (
              <p className="mt-1 text-xs text-muted-foreground">
                {STATUS_LABELS[event.fromStatus]} → {STATUS_LABELS[event.toStatus]}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}
