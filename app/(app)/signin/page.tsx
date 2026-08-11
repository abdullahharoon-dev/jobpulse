import { redirect } from 'next/navigation'

import { signIn } from '@/auth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { isGoogleOAuthConfigured } from '@/lib/gmail/oauth'
import { currentUserId } from '@/lib/session'

export default async function SignInPage() {
  const userId = await currentUserId()
  if (userId) redirect('/applications')

  const configured = isGoogleOAuthConfigured()

  return (
    <div className="mx-auto max-w-md py-16">
      <Card>
        <CardHeader>
          <CardTitle>Sign in to JobPulse</CardTitle>
          <CardDescription>
            Signing in asks only for your name and email address. Gmail access is a separate step
            you can take later, or never.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {configured ? (
            <form
              action={async () => {
                'use server'
                await signIn('google', { redirectTo: '/applications' })
              }}
            >
              <Button type="submit" className="w-full" size="lg">
                Continue with Google
              </Button>
            </form>
          ) : (
            /* Explaining the gap here beats sending the user to Google, which
               reports only "Missing required parameter: client_id" and names no
               variable to set. */
            <div className="space-y-4 text-sm">
              <div className="rounded-lg border border-transparent bg-status-interviewing px-4 py-3">
                <p className="font-semibold text-status-interviewing-fg">
                  Google sign-in isn&apos;t configured yet
                </p>
                <p className="mt-1 text-muted-foreground">
                  <code className="rounded bg-muted px-1 py-0.5 text-xs">AUTH_GOOGLE_ID</code> and{' '}
                  <code className="rounded bg-muted px-1 py-0.5 text-xs">AUTH_GOOGLE_SECRET</code>{' '}
                  are empty in <code className="rounded bg-muted px-1 py-0.5 text-xs">.env</code>.
                </p>
              </div>

              <ol className="ml-5 list-decimal space-y-2 text-muted-foreground">
                <li>
                  In{' '}
                  <a
                    href="https://console.cloud.google.com/apis/credentials"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="underline underline-offset-4"
                  >
                    Google Cloud Credentials
                  </a>
                  , create an <strong className="text-foreground">OAuth client ID</strong> of type
                  Web application.
                </li>
                <li>
                  Add both redirect URIs — login and the Gmail grant are separate flows:
                  <pre className="mt-1 overflow-x-auto rounded bg-muted p-2 text-xs">
                    http://localhost:3000/api/auth/callback/google{'\n'}
                    http://localhost:3000/api/gmail/callback
                  </pre>
                </li>
                <li>
                  Paste the client ID and secret into <code>.env</code>, then restart the dev
                  server — <code>.env</code> is read at startup.
                </li>
              </ol>

              <p className="text-xs text-muted-foreground">
                To browse the UI without Google, run with{' '}
                <code className="rounded bg-muted px-1 py-0.5">DEV_AUTH_BYPASS=1</code>.
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
