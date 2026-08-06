import { z } from 'zod'

/**
 * Schemas and prompts for the two classification stages.
 *
 * Provider-independent on purpose. Whether the request goes to Anthropic or to a
 * model on Hugging Face, the schema and the wording are identical — so switching
 * provider changes cost and latency, never behaviour. It also means the hard-won
 * prompt rules below (the "move forward with other candidates" trap, the ATS
 * company rule) are written once.
 */

// ---------------------------------------------------------------------------
// Stage A — relevance
// ---------------------------------------------------------------------------

export const relevanceSchema = z.object({
  relevant: z
    .boolean()
    .describe(
      'True only if this email concerns a job application the recipient personally made, or a recruiter contacting them about a role.',
    ),
})

export type RelevanceResult = z.infer<typeof relevanceSchema>

export const STAGE_A_SYSTEM = `You decide whether an email is part of someone's job search.

Answer true only when the email is:
- about a job application this person submitted (confirmation, interview, rejection, offer), or
- a recruiter or hiring manager contacting them about a role.

Answer false for everything else, including:
- newsletters or articles that merely discuss hiring, recruiting or the job market
- job-board digests and "jobs you may be interested in" alerts
- applications that are not for jobs (conference tickets, grants, courses, housing)
- personal mail that happens to mention an interview
- marketing, invoices, receipts and notifications

You see only the sender, subject and a short preview. Judge from those.

Reply with JSON only, in the form {"relevant": true} or {"relevant": false}. No explanation, no markdown fences.`

export function stageAUserMessage(input: { from: string; subject: string; snippet: string }): string {
  return `From: ${input.from}\nSubject: ${input.subject}\nPreview: ${input.snippet}`
}

// ---------------------------------------------------------------------------
// Stage B — extraction
// ---------------------------------------------------------------------------

export const EMAIL_CATEGORIES = [
  'CONFIRMATION',
  'INTERVIEW_INVITE',
  'REJECTION',
  'OFFER',
  'RECRUITER_OUTREACH',
  'IGNORE',
] as const

export const extractionSchema = z.object({
  category: z.enum(EMAIL_CATEGORIES).describe('What this email does to the application.'),
  company: z
    .string()
    .nullable()
    .describe(
      'The employer this email is about. Null if genuinely unclear. Never the applicant tracking system.',
    ),
  jobTitle: z.string().nullable().describe('The role, if stated. Null otherwise.'),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe('How certain you are of the category and company, 0 to 1.'),
})

export type ExtractionResult = z.infer<typeof extractionSchema>

export const STAGE_B_SYSTEM = `Extract structured facts from a job-search email.

Categories:
- CONFIRMATION — acknowledges an application was received. No decision yet.
- INTERVIEW_INVITE — invites to an interview, call, screen, or take-home/assessment. Any forward progress toward being hired.
- REJECTION — declines the application, at any stage.
- OFFER — offers the job.
- RECRUITER_OUTREACH — a recruiter approaching about a role the person did NOT apply to.
- IGNORE — not about a job application the recipient made.

Rules that decide the hard cases:
- Read the outcome, not the vocabulary. "We have decided to move forward with other candidates" is a REJECTION even though it says "move forward". So is "we will not be proceeding" and "the position has been filled".
- A take-home exercise, coding challenge or assessment is INTERVIEW_INVITE — it is a step forward, not a notification.
- Distinguish who initiated. If the person applied, it is CONFIRMATION/INTERVIEW_INVITE/REJECTION/OFFER. If the sender approached them cold, it is RECRUITER_OUTREACH.
- The company is the EMPLOYER, never the platform. Mail from Greenhouse, Lever, Ashby, Workday, SmartRecruiters or similar is sent on an employer's behalf; the employer is usually in the sender's display name or the subject. Never answer "Greenhouse" or "Lever".
- Give the company as written, without legal suffixes like Inc or Ltd.
- Use null for company or jobTitle rather than guessing. A wrong company is worse than no company, because it attaches this email to the wrong application.

Confidence should reflect real uncertainty. Use below 0.5 when the category or company is a guess.

Reply with JSON only. No explanation, no markdown fences.`

export function stageBUserMessage(input: { from: string; subject: string; body: string }): string {
  return `From: ${input.from}\nSubject: ${input.subject}\n\n${input.body}`
}

/**
 * Recover a JSON object from a response that is not clean JSON.
 *
 * Only the Hugging Face path needs this. Anthropic's structured outputs
 * guarantee schema conformance, but on Hugging Face the guarantee depends on the
 * model and the upstream provider — some wrap JSON in markdown fences, and
 * reasoning models may emit a <think> block first. Salvaging that is much better
 * than discarding a correctly-classified email over formatting.
 */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim()

  try {
    return JSON.parse(trimmed)
  } catch {
    // fall through to salvage attempts
  }

  // Strip reasoning-model preambles and markdown fences.
  const withoutThinking = trimmed.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fenced = withoutThinking.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim())
    } catch {
      // keep going
    }
  }

  // Last resort: the outermost {...} span.
  const start = withoutThinking.indexOf('{')
  const end = withoutThinking.lastIndexOf('}')
  if (start !== -1 && end > start) {
    return JSON.parse(withoutThinking.slice(start, end + 1))
  }

  throw new Error('Response contained no JSON object')
}
