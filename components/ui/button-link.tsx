import Link from 'next/link'
import type { ComponentProps } from 'react'
import type { VariantProps } from 'class-variance-authority'

import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * A Link styled as a button.
 *
 * This shadcn build sits on Base UI rather than Radix, so <Button> has no
 * `asChild` prop. Composing the variants onto a real <Link> keeps navigation as
 * an anchor (middle-click, open-in-new-tab, and crawling all still work) instead
 * of a button that navigates via JS.
 */
export function ButtonLink({
  className,
  variant,
  size,
  ...props
}: ComponentProps<typeof Link> & VariantProps<typeof buttonVariants>) {
  return <Link className={cn(buttonVariants({ variant, size, className }))} {...props} />
}
