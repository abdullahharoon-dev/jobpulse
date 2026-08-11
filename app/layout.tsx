import type { Metadata } from 'next'
import { Inter, JetBrains_Mono, Space_Grotesk } from 'next/font/google'

import { Toaster } from '@/components/ui/sonner'
import { isDevBypassActive } from '@/lib/session'

import './globals.css'

/**
 * Three faces, each with a job: Space Grotesk for display headings, Inter for
 * everything read as prose or UI, JetBrains Mono for the small technical labels
 * (scopes, pipeline stages, row sources) where a fixed width reads as precision.
 */
const inter = Inter({ variable: '--font-inter', subsets: ['latin'] })
const spaceGrotesk = Space_Grotesk({
  variable: '--font-space-grotesk',
  subsets: ['latin'],
  weight: ['500', '600', '700'],
})
const jetbrainsMono = JetBrains_Mono({
  variable: '--font-jetbrains-mono',
  subsets: ['latin'],
  weight: ['400', '500'],
})

export const metadata: Metadata = {
  title: 'JobPulse — your inbox already knows where you applied',
  description:
    'A job application tracker that updates itself from Gmail. Read-only access, two-stage classification, and a review queue for anything it is not sure about.',
}

/**
 * Deliberately bare: html, body, the dev banner and toasts.
 *
 * The application chrome — header, nav, centred container — lives in
 * app/(app)/layout.tsx instead, because the marketing page at / needs
 * full-bleed sections (a sticky nav of its own, edge-to-edge colour bands) that
 * a max-width wrapper here would forbid.
 */
export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {isDevBypassActive() && (
          <div className="bg-jp-accent px-4 py-1.5 text-center text-xs font-medium text-jp-accent-ink">
            Dev auth bypass active — signed in as the seed user. Impossible in production.
          </div>
        )}
        {children}
        <Toaster />
      </body>
    </html>
  )
}
