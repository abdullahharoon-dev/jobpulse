import { STATUS_LABELS } from '@/lib/application-display'
import type { DisplayStatus } from '@/lib/ghosted'
import { cn } from '@/lib/utils'

/**
 * The one place a status becomes a colour.
 *
 * Used by the applications table, the review queue, the timeline and the board
 * preview on the marketing page — so the screenshot on the homepage cannot drift
 * away from the product it is advertising.
 *
 * Ghosted is a dashed outline with no fill on purpose: it is a calculated
 * observation about silence, not a state anybody set, and the visual weight
 * should say so. Every filled pair below was checked against WCAG AA; the
 * weakest is Ghosted at 4.85:1.
 *
 * Colours come from CSS variables rather than Tailwind's palette so the
 * design tokens stay in one file (app/globals.css).
 */
const STYLES: Record<DisplayStatus, string> = {
  SAVED: 'border-transparent bg-status-saved text-status-saved-fg',
  APPLIED: 'border-transparent bg-status-applied text-status-applied-fg',
  INTERVIEWING: 'border-transparent bg-status-interviewing text-status-interviewing-fg',
  OFFER: 'border-transparent bg-status-offer text-status-offer-fg',
  REJECTED: 'border-transparent bg-status-rejected text-status-rejected-fg',
  GHOSTED: 'border-dashed border-status-ghosted-border bg-transparent text-status-ghosted-fg',
}

export function StatusBadge({
  status,
  className,
}: {
  status: DisplayStatus
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-3 py-0.75 text-[13px] font-semibold whitespace-nowrap',
        STYLES[status],
        className,
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  )
}
