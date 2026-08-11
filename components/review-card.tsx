'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  confirmReviewItem,
  createFromReviewItem,
  dismissReviewItem,
} from '@/app/(app)/review/actions'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { DisplayStatus } from '@/lib/ghosted'

export type ReviewItemView = {
  id: string
  fromName: string | null
  fromAddress: string
  subject: string
  snippet: string
  receivedAt: string
  category: string
  confidence: number
  matchReason: string | null
  proposedStatus: DisplayStatus | null
  extractedCompany: string | null
  extractedTitle: string | null
  suggestion: { id: string; company: string; title: string; status: DisplayStatus } | null
}

export type ApplicationOption = { id: string; company: string; title: string }

const CATEGORY_COPY: Record<string, string> = {
  CONFIRMATION: 'Application received',
  INTERVIEW_INVITE: 'Interview or next step',
  REJECTION: 'Rejection',
  OFFER: 'Offer',
  RECRUITER_OUTREACH: 'Recruiter got in touch',
  UNKNOWN: 'Could not classify',
  IGNORE: 'Not job related',
}

/** Bare address without the display name, for the "from" line. */
function bareAddress(from: string): string {
  return from.match(/<([^>]+)>/)?.[1] ?? from
}

export function ReviewCard({
  item,
  applications,
}: {
  item: ReviewItemView
  applications: ApplicationOption[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [mode, setMode] = useState<'default' | 'pick' | 'create'>('default')
  const [chosenId, setChosenId] = useState(item.suggestion?.id ?? '')
  const [company, setCompany] = useState(item.extractedCompany ?? '')
  const [title, setTitle] = useState(item.extractedTitle ?? '')

  function run(action: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    startTransition(async () => {
      const result = await action()
      if (result.ok) {
        toast.success(result.message ?? 'Done')
        router.refresh()
      } else {
        toast.error(result.error ?? 'Something went wrong')
      }
    })
  }

  return (
    <Card>
      <CardContent className="space-y-5 pt-6">
        {/* The email itself — sender, subject and Gmail's snippet. Enough to
            recognise it without the body ever having been stored. */}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-sm font-medium">
              {item.fromName ?? bareAddress(item.fromAddress)}
              <span className="ml-2 font-normal text-muted-foreground">
                {bareAddress(item.fromAddress)}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">{item.receivedAt}</p>
          </div>

          <p className="mt-1.5 font-medium">{item.subject}</p>
          <p className="mt-1 text-sm text-muted-foreground">{item.snippet}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded bg-muted px-2 py-1 font-medium">
            {CATEGORY_COPY[item.category] ?? item.category}
          </span>
          <span className="text-muted-foreground">
            confidence {(item.confidence * 100).toFixed(0)}%
          </span>
          {item.extractedCompany && (
            <span className="text-muted-foreground">read as “{item.extractedCompany}”</span>
          )}
        </div>

        {/* What the app thinks, and why — in plain words. */}
        <div className="rounded-md border bg-muted/30 px-4 py-3 text-sm">
          {item.suggestion ? (
            <>
              <p>
                We think this is about your{' '}
                <span className="font-medium">{item.suggestion.company}</span> application (
                {item.suggestion.title}).
              </p>
              {item.proposedStatus && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground">
                  Would move it <StatusBadge status={item.suggestion.status} /> →{' '}
                  <StatusBadge status={item.proposedStatus} />
                </p>
              )}
            </>
          ) : (
            <p>This email doesn&apos;t match any application you&apos;re tracking.</p>
          )}
          {item.matchReason && (
            <p className="mt-2 text-xs text-muted-foreground">{item.matchReason}</p>
          )}
        </div>

        {mode === 'pick' && (
          <div className="space-y-2">
            <Label htmlFor={`pick-${item.id}`}>Link to a different application</Label>
            <select
              id={`pick-${item.id}`}
              value={chosenId}
              onChange={(event) => setChosenId(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="">Choose an application…</option>
              {applications.map((application) => (
                <option key={application.id} value={application.id}>
                  {application.company} — {application.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {mode === 'create' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor={`company-${item.id}`}>Company</Label>
              <Input
                id={`company-${item.id}`}
                value={company}
                onChange={(event) => setCompany(event.target.value)}
              />
            </div>
            <div>
              <Label htmlFor={`title-${item.id}`}>Job title</Label>
              <Input
                id={`title-${item.id}`}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Optional"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          {mode === 'default' && (
            <>
              {item.suggestion && (
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() => run(() => confirmReviewItem(item.id))}
                >
                  {pending ? 'Working…' : 'Confirm'}
                </Button>
              )}
              {applications.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setMode('pick')}
                >
                  {item.suggestion ? 'Different application' : 'Link to an application'}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setMode('create')}
              >
                Create new application
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => run(() => dismissReviewItem(item.id))}
              >
                Dismiss
              </Button>
            </>
          )}

          {mode === 'pick' && (
            <>
              <Button
                size="sm"
                disabled={pending || !chosenId}
                onClick={() => run(() => confirmReviewItem(item.id, chosenId))}
              >
                {pending ? 'Working…' : 'Link and apply'}
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMode('default')}>
                Cancel
              </Button>
            </>
          )}

          {mode === 'create' && (
            <>
              <Button
                size="sm"
                disabled={pending || company.trim().length === 0}
                onClick={() =>
                  run(() => createFromReviewItem(item.id, { company, title: title || undefined }))
                }
              >
                {pending ? 'Creating…' : 'Create application'}
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setMode('default')}>
                Cancel
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
