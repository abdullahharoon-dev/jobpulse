import Link from 'next/link'

import { PRESETS, configuredProvider } from '@/lib/classify/providers'

export const metadata = { title: 'Privacy — JobPulse' }

/**
 * What this page may honestly claim depends on which classifier is configured,
 * so it reads the configuration rather than hard-coding a provider.
 *
 * The distinction that matters is whether the provider may train on what is sent.
 * Anthropic's API does not. Google's Gemini FREE tier explicitly may (the paid
 * tier does not). A local model sends nothing anywhere. Stating "we never train
 * on your data" regardless would be a claim this app cannot make on the user's
 * behalf.
 */
type ProviderDisclosure = {
  name: string
  /** Where the content goes. */
  destination: string
  /** Whether that party may use it to improve their models. */
  training: string
}

function disclosure(): ProviderDisclosure | null {
  const provider = configuredProvider()
  if (!provider) return null

  if (provider === 'anthropic') {
    return {
      name: 'Anthropic',
      destination: "Anthropic's API",
      training: 'Anthropic does not train its models on API inputs.',
    }
  }

  if (provider === 'ollama') {
    return {
      name: 'a model running on this machine',
      destination: 'a local model — it does not leave the machine running JobPulse',
      training: 'Nothing is sent to any third party, so no third party can train on it.',
    }
  }

  if (provider === 'gemini') {
    return {
      name: 'Google Gemini',
      destination: "Google's Gemini API",
      training:
        'Google’s free Gemini tier permits Google to use submitted content to improve its products; the paid tier does not. Check which tier this deployment uses before treating the content as private to you.',
    }
  }

  return {
    name: PRESETS[provider].label,
    destination: `${PRESETS[provider].label} (${PRESETS[provider].baseURL})`,
    training:
      'Check that provider’s terms for whether submitted content may be used to improve their models — policies differ, and free tiers are often less restrictive than paid ones.',
  }
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-medium tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-sm text-muted-foreground">{children}</div>
    </section>
  )
}

export default function PrivacyPage() {
  const provider = disclosure()

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight">How your data is handled</h1>
      <p className="mt-4 text-muted-foreground">
        JobPulse reads your Gmail to work out which emails are about which job application. This
        page describes exactly what it accesses, what it keeps, and what it never keeps.
      </p>

      <Section title="What access is requested">
        <p>
          Signing in asks Google only for your name and email address. Gmail access is a{' '}
          <strong className="text-foreground">separate consent step</strong> you take deliberately,
          and can skip entirely — the tracker works by hand without it.
        </p>
        <p>
          The Gmail scope requested is{' '}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">gmail.readonly</code>. It is
          read-only: JobPulse is technically incapable of sending, deleting or modifying mail, or of
          changing anything in your Google account.
        </p>
      </Section>

      <Section title="What is stored">
        <p>For an email the app decides is about a job application, it keeps:</p>
        <ul className="ml-5 list-disc space-y-1">
          <li>the sender&apos;s name and address</li>
          <li>the subject line</li>
          <li>
            Gmail&apos;s own preview snippet — roughly the first 150 characters that Gmail already
            shows in your inbox list
          </li>
          <li>the date received, and Gmail&apos;s message and thread identifiers</li>
          <li>
            the classification result: a category, the company and job title it read, and a
            confidence score
          </li>
        </ul>
        <p>
          That is the minimum needed for a review card to be recognisable. Asking you to confirm{' '}
          <em>“is this about TechCorp?”</em> with nothing but a category and a number would be asking
          you to confirm a guess against a guess.
        </p>
      </Section>

      <Section title="What is never stored">
        <p>
          <strong className="text-foreground">Message bodies are never written to the database.</strong>{' '}
          A body is fetched only when the classifier is about to read it, held in memory for the
          duration of that one request, and discarded when the request ends. It is never logged.
        </p>
        <p>
          Emails that are not about your job search are not stored at all. Most are discarded before
          any network call by a local filter that reads only the sender, subject and snippet.
        </p>
        <p>Attachments are never downloaded.</p>
      </Section>

      <Section title="Where your Gmail token is kept">
        <p>
          Google issues a refresh token so the app can check for new mail on a schedule. It is
          encrypted with AES-256-GCM before being written to the database and is decrypted only
          in-memory, at the moment a sync runs.
        </p>
        <p>
          GCM is authenticated encryption, so a corrupted or tampered value fails loudly on decrypt
          rather than being used.
        </p>
      </Section>

      <Section title="What the classifier sees">
        <p>
          Classification happens in two stages. The first sees only the sender, subject and
          snippet. The second — which runs only for mail that passed the first — sees the sender,
          subject and up to about 4,000 characters of body text, with quoted reply chains removed.
          Most email never reaches either stage: a local filter discards it first, using nothing but
          the sender, subject and snippet.
        </p>

        {provider ? (
          <>
            <p>
              This deployment sends that content to{' '}
              <strong className="text-foreground">{provider.destination}</strong>.
            </p>
            <p>{provider.training}</p>
          </>
        ) : (
          <p>
            No classifier is configured on this deployment, so no email content is sent anywhere
            for classification.
          </p>
        )}

        <p>
          Either way, nothing sent for classification is stored by JobPulse beyond the structured
          result described above.
        </p>
      </Section>

      <Section title="Disconnecting">
        <p>
          Disconnecting on the{' '}
          <Link href="/settings/gmail" className="underline underline-offset-4">
            Gmail settings page
          </Link>{' '}
          deletes the stored token — the only copy the app holds — and revokes the grant at Google,
          so JobPulse also disappears from your Google account permissions.
        </p>
        <p>
          Items still waiting in the review queue are deleted too, since they refer to mail the app
          can no longer read. Your applications and their timelines are untouched: they are yours,
          and most of them will have been created by you.
        </p>
      </Section>

      <Section title="Who can see your data">
        <p>
          Every query is scoped to your user account. There is no shared or aggregate view, no
          analytics on email content, and no third party receives your mail beyond the classification
          calls described above.
        </p>
      </Section>

      <div className="mt-12 border-t pt-6">
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">
          ← Back
        </Link>
      </div>
    </div>
  )
}
