'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import type { ApplicationStatus } from '@/generated/prisma/enums'
import { db } from '@/lib/db'
import { normalizeCompany, normalizeCompanyCompact, normalizeTitle } from '@/lib/normalize'
import { requireUserIdOrThrow } from '@/lib/session'

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const STATUSES = ['SAVED', 'APPLIED', 'INTERVIEWING', 'OFFER', 'REJECTED'] as const
const LOCATIONS = ['REMOTE', 'HYBRID', 'ONSITE'] as const

/** Empty string from an unfilled form field means "not set", not "invalid". */
const blankToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value

/**
 * URL validated by construction rather than by a regex or a version-specific
 * Zod string format, so this keeps working across Zod majors.
 */
const optionalUrl = z.preprocess(
  blankToNull,
  z
    .string()
    .trim()
    .max(2000)
    .refine(
      (value) => {
        try {
          const parsed = new URL(value)
          return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        } catch {
          return false
        }
      },
      { message: 'Enter a valid http(s) URL' },
    )
    .nullable(),
)

const optionalText = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable())

const optionalInt = z.preprocess(
  blankToNull,
  z.coerce.number().int().min(0).max(100_000_000).nullable(),
)

const optionalDate = z.preprocess(
  blankToNull,
  z.coerce.date().nullable(),
)

const applicationInput = z.object({
  company: z.string().trim().min(1, 'Company is required').max(200),
  title: z.string().trim().min(1, 'Job title is required').max(200),
  url: optionalUrl,
  status: z.enum(STATUSES),
  appliedAt: optionalDate,
  locationType: z.preprocess(blankToNull, z.enum(LOCATIONS).nullable()),
  salaryMin: optionalInt,
  salaryMax: optionalInt,
  salaryCurrency: optionalText(8),
  notes: optionalText(5000),
  cvVersion: optionalText(100),
})

export type ActionResult =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> }

function parseForm(formData: FormData) {
  return applicationInput.safeParse({
    company: formData.get('company'),
    title: formData.get('title'),
    url: formData.get('url'),
    status: formData.get('status'),
    appliedAt: formData.get('appliedAt'),
    locationType: formData.get('locationType'),
    salaryMin: formData.get('salaryMin'),
    salaryMax: formData.get('salaryMax'),
    salaryCurrency: formData.get('salaryCurrency'),
    notes: formData.get('notes'),
    cvVersion: formData.get('cvVersion'),
  })
}

function flatten(error: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_')
    ;(fieldErrors[key] ??= []).push(issue.message)
  }
  return fieldErrors
}

/**
 * Salary range sanity. Not expressible as a per-field rule, and worth catching
 * because a reversed range silently renders as a nonsense span.
 */
function validateSalaryRange(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null && min > max) {
    return 'Minimum salary cannot be greater than maximum'
  }
  return null
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export async function createApplication(formData: FormData): Promise<ActionResult> {
  const userId = await requireUserIdOrThrow()

  const parsed = parseForm(formData)
  if (!parsed.success) {
    return { ok: false, error: 'Please fix the highlighted fields', fieldErrors: flatten(parsed.error) }
  }
  const input = parsed.data

  const rangeError = validateSalaryRange(input.salaryMin, input.salaryMax)
  if (rangeError) return { ok: false, error: rangeError, fieldErrors: { salaryMin: [rangeError] } }

  // A status past SAVED with no date is treated as "applied now" rather than
  // rejected as invalid — the user's intent is unambiguous.
  const appliedAt = input.appliedAt ?? (input.status === 'SAVED' ? null : new Date())
  const now = new Date()

  const created = await db.$transaction(async (tx) => {
    const application = await tx.application.create({
      data: {
        userId,
        company: input.company,
        companyNormalized: normalizeCompany(input.company),
        companyCompact: normalizeCompanyCompact(input.company),
        title: input.title,
        titleNormalized: normalizeTitle(input.title),
        url: input.url,
        status: input.status,
        statusSource: 'MANUAL',
        statusSetAt: now,
        appliedAt,
        locationType: input.locationType,
        salaryMin: input.salaryMin,
        salaryMax: input.salaryMax,
        salaryCurrency: input.salaryCurrency ?? (input.salaryMin || input.salaryMax ? 'USD' : null),
        notes: input.notes,
        cvVersion: input.cvVersion,
        lastActivityAt: now,
      },
    })

    await tx.timelineEvent.create({
      data: {
        applicationId: application.id,
        type: 'CREATED',
        description: `Added ${input.company} — ${input.title}`,
        source: 'MANUAL',
        toStatus: input.status,
        occurredAt: now,
      },
    })

    return application
  })

  revalidatePath('/applications')
  redirect(`/applications/${created.id}`)
}

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

export async function updateApplication(id: string, formData: FormData): Promise<ActionResult> {
  const userId = await requireUserIdOrThrow()

  const parsed = parseForm(formData)
  if (!parsed.success) {
    return { ok: false, error: 'Please fix the highlighted fields', fieldErrors: flatten(parsed.error) }
  }
  const input = parsed.data

  const rangeError = validateSalaryRange(input.salaryMin, input.salaryMax)
  if (rangeError) return { ok: false, error: rangeError, fieldErrors: { salaryMin: [rangeError] } }

  const existing = await db.application.findFirst({
    where: { id, userId },
    select: { id: true, status: true },
  })
  if (!existing) return { ok: false, error: 'Application not found' }

  const statusChanged = existing.status !== input.status
  const now = new Date()

  await db.$transaction(async (tx) => {
    await tx.application.update({
      where: { id },
      data: {
        company: input.company,
        companyNormalized: normalizeCompany(input.company),
        companyCompact: normalizeCompanyCompact(input.company),
        title: input.title,
        titleNormalized: normalizeTitle(input.title),
        url: input.url,
        status: input.status,
        // A human touched this. lib/transitions.ts raises the auto-apply
        // confidence bar from 0.85 to 0.92 on rows marked MANUAL.
        ...(statusChanged ? { statusSource: 'MANUAL' as const, statusSetAt: now } : {}),
        appliedAt: input.appliedAt,
        locationType: input.locationType,
        salaryMin: input.salaryMin,
        salaryMax: input.salaryMax,
        salaryCurrency: input.salaryCurrency ?? (input.salaryMin || input.salaryMax ? 'USD' : null),
        notes: input.notes,
        cvVersion: input.cvVersion,
        lastActivityAt: now,
      },
    })

    if (statusChanged) {
      await tx.timelineEvent.create({
        data: {
          applicationId: id,
          type: 'STATUS_CHANGE',
          description: `Status changed from ${existing.status.toLowerCase()} to ${input.status.toLowerCase()}`,
          source: 'MANUAL',
          fromStatus: existing.status,
          toStatus: input.status,
          occurredAt: now,
        },
      })
    }
  })

  revalidatePath('/applications')
  revalidatePath(`/applications/${id}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Status-only change (used by the detail page's quick actions)
// ---------------------------------------------------------------------------

const statusOnly = z.object({ status: z.enum(STATUSES) })

export async function setStatus(id: string, formData: FormData): Promise<ActionResult> {
  const userId = await requireUserIdOrThrow()

  const parsed = statusOnly.safeParse({ status: formData.get('status') })
  if (!parsed.success) return { ok: false, error: 'Invalid status' }
  const status: ApplicationStatus = parsed.data.status

  const existing = await db.application.findFirst({
    where: { id, userId },
    select: { id: true, status: true, appliedAt: true },
  })
  if (!existing) return { ok: false, error: 'Application not found' }
  if (existing.status === status) return { ok: true }

  const now = new Date()

  await db.$transaction(async (tx) => {
    await tx.application.update({
      where: { id },
      data: {
        status,
        statusSource: 'MANUAL',
        statusSetAt: now,
        lastActivityAt: now,
        // Moving off SAVED for the first time implies an application date.
        ...(existing.appliedAt === null && status !== 'SAVED' ? { appliedAt: now } : {}),
      },
    })

    await tx.timelineEvent.create({
      data: {
        applicationId: id,
        type: 'STATUS_CHANGE',
        description: `Status changed from ${existing.status.toLowerCase()} to ${status.toLowerCase()}`,
        source: 'MANUAL',
        fromStatus: existing.status,
        toStatus: status,
        occurredAt: now,
      },
    })
  })

  revalidatePath('/applications')
  revalidatePath(`/applications/${id}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

const noteInput = z.object({ note: z.string().trim().min(1, 'Note cannot be empty').max(2000) })

export async function addNote(id: string, formData: FormData): Promise<ActionResult> {
  const userId = await requireUserIdOrThrow()

  const parsed = noteInput.safeParse({ note: formData.get('note') })
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid note' }

  const existing = await db.application.findFirst({ where: { id, userId }, select: { id: true } })
  if (!existing) return { ok: false, error: 'Application not found' }

  const now = new Date()

  await db.$transaction(async (tx) => {
    await tx.timelineEvent.create({
      data: {
        applicationId: id,
        type: 'NOTE',
        description: parsed.data.note,
        source: 'MANUAL',
        occurredAt: now,
      },
    })
    // A note counts as activity — it resets the ghosted clock, which is right:
    // you were still engaged with this application.
    await tx.application.update({ where: { id }, data: { lastActivityAt: now } })
  })

  revalidatePath(`/applications/${id}`)
  revalidatePath('/applications')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export async function deleteApplication(id: string): Promise<ActionResult> {
  const userId = await requireUserIdOrThrow()

  const existing = await db.application.findFirst({ where: { id, userId }, select: { id: true } })
  if (!existing) return { ok: false, error: 'Application not found' }

  // Timeline events cascade; review items null out their suggestion.
  await db.application.delete({ where: { id } })

  revalidatePath('/applications')
  redirect('/applications')
}

// ---------------------------------------------------------------------------
// useActionState adapters
//
// React's useActionState calls (prevState, formData). The actions above take
// their own arguments, so these thin wrappers adapt the shape rather than
// contorting the action signatures around a UI hook.
// ---------------------------------------------------------------------------

export async function createFormAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return createApplication(formData)
}

export async function updateFormAction(
  id: string,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return updateApplication(id, formData)
}

export async function addNoteFormAction(
  id: string,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return addNote(id, formData)
}
