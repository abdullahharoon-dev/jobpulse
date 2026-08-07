import type { gmail_v1 } from 'googleapis'

import { extractBodyText, type RawBodyPart } from '@/lib/email-body'
import type { GmailClient } from '@/lib/gmail/client'
import { withRetry } from '@/lib/retry'

/**
 * Fetching message content, in two deliberately separate steps.
 *
 * Metadata (headers + Gmail's snippet) is enough for the prefilter and Stage A.
 * The body is fetched only when Stage B is actually going to run, so bodies are
 * pulled for the smallest possible set of messages — that is both a cost saving
 * and the practical form of the privacy promise.
 */

export type MessageMetadata = {
  id: string
  threadId: string
  from: string
  subject: string
  snippet: string
  receivedAt: Date
  headers: Record<string, string>
  labelIds: string[]
}

const WANTED_HEADERS = [
  'From',
  'Subject',
  'Date',
  'List-Unsubscribe',
  'List-Id',
  'Precedence',
  'Auto-Submitted',
]

function headerMap(headers: gmail_v1.Schema$MessagePartHeader[] | undefined) {
  const map: Record<string, string> = {}
  for (const header of headers ?? []) {
    if (header.name && header.value) map[header.name] = header.value
  }
  return map
}

function headerValue(map: Record<string, string>, name: string): string {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(map)) {
    if (key.toLowerCase() === target) return value
  }
  return ''
}

export async function fetchMetadata(
  gmail: GmailClient,
  messageId: string,
): Promise<MessageMetadata | null> {
  const response = await withRetry(() =>
    gmail.users.messages.get({
      userId: 'me',
      id: messageId,
      // format=metadata returns headers and the snippet but NOT the body.
      format: 'metadata',
      metadataHeaders: WANTED_HEADERS,
    }),
  )

  const message = response.data
  if (!message.id) return null

  const headers = headerMap(message.payload?.headers)
  const internalDate = message.internalDate ? Number(message.internalDate) : NaN

  return {
    id: message.id,
    threadId: message.threadId ?? message.id,
    from: headerValue(headers, 'From'),
    subject: headerValue(headers, 'Subject'),
    // Gmail's own preview text. Storing this is what makes a review card
    // recognisable without persisting the body.
    snippet: message.snippet ?? '',
    receivedAt: Number.isFinite(internalDate) ? new Date(internalDate) : new Date(),
    headers,
    labelIds: message.labelIds ?? [],
  }
}

/** Walk the MIME tree and decode every text part. */
function collectParts(part: gmail_v1.Schema$MessagePart | undefined, into: RawBodyPart[]): void {
  if (!part) return

  const mimeType = part.mimeType ?? ''
  const data = part.body?.data

  if (data && (mimeType === 'text/plain' || mimeType === 'text/html')) {
    into.push({ mimeType, text: Buffer.from(data, 'base64url').toString('utf8') })
  }

  for (const child of part.parts ?? []) collectParts(child, into)
}

/**
 * Fetch and clean a message body.
 *
 * The returned string lives in memory for the duration of one request and is
 * never written to the database.
 */
export async function fetchBodyText(gmail: GmailClient, messageId: string): Promise<string> {
  const response = await withRetry(() =>
    gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' }),
  )

  const parts: RawBodyPart[] = []
  collectParts(response.data.payload, parts)

  // A single-part message carries its content on the top-level payload body.
  if (parts.length === 0 && response.data.payload?.body?.data) {
    parts.push({
      mimeType: response.data.payload.mimeType ?? 'text/plain',
      text: Buffer.from(response.data.payload.body.data, 'base64url').toString('utf8'),
    })
  }

  const text = extractBodyText(parts)
  // Fall back to the snippet rather than sending Stage B an empty body.
  return text || (response.data.snippet ?? '')
}
