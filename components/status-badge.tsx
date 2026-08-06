import { Badge } from '@/components/ui/badge'
import { STATUS_LABELS } from '@/lib/application-display'
import type { DisplayStatus } from '@/lib/ghosted'
import { cn } from '@/lib/utils'

/**
 * Ghosted is styled as a dashed outline rather than a solid colour on purpose:
 * it is a calculated observation about silence, not a state anybody set, and the
 * visual weight should say so.
 */
const STYLES: Record<DisplayStatus, string> = {
  SAVED: 'border-transparent bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  APPLIED: 'border-transparent bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  INTERVIEWING:
    'border-transparent bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
  OFFER:
    'border-transparent bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
  REJECTED: 'border-transparent bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-300',
  GHOSTED:
    'border-dashed border-zinc-400 bg-transparent text-zinc-500 dark:border-zinc-600 dark:text-zinc-400',
}

export function StatusBadge({
  status,
  className,
}: {
  status: DisplayStatus
  className?: string
}) {
  return (
    <Badge variant="outline" className={cn('font-medium', STYLES[status], className)}>
      {STATUS_LABELS[status]}
    </Badge>
  )
}
