/**
 * Turning a Gmail message body into the minimum text the classifier needs.
 *
 * Everything here runs in memory for the duration of one request. Nothing this
 * module produces is ever written to the database — the privacy promise is that
 * only sender, subject, Gmail's own snippet and the classification result are
 * persisted.
 */

/** Hard cap on what is sent to the model. */
export const MAX_BODY_CHARS = 4000

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
}

function decodeEntities(input: string): string {
  return input
    .replace(/&[a-z#0-9]+;/gi, (entity) => {
      const known = ENTITIES[entity.toLowerCase()]
      if (known) return known
      const numeric = entity.match(/^&#(\d+);$/)
      if (numeric) return String.fromCodePoint(Number(numeric[1]))
      const hex = entity.match(/^&#x([0-9a-f]+);$/i)
      if (hex) return String.fromCodePoint(parseInt(hex[1]!, 16))
      return entity
    })
}

/** Very small HTML-to-text pass. Enough for email, not a general parser. */
export function htmlToText(html: string): string {
  const withBreaks = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|tr|li|h[1-6]|table)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')

  return decodeEntities(withBreaks)
    .replace(/[ \t ]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    // Collapse blank runs AFTER trimming each line. The other order leaves
    // whitespace-only lines intact, so they do not look blank to the collapse
    // and "<p>A</p><p></p><p></p><p>B</p>" keeps three newlines instead of two.
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Markers that begin a quoted reply chain. Everything from the first match
 * onward is dropped.
 *
 * This matters for accuracy, not just token count: an interview invite that
 * quotes the original rejection underneath it would otherwise give the model
 * contradictory evidence in one blob.
 */
const QUOTE_MARKERS: RegExp[] = [
  /^\s*On\s.{1,120}\bwrote:\s*$/im,
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/im,
  /^\s*_{5,}\s*$/m,
  /^\s*From:\s.+$/im,
  /^\s*Sent from my (?:iPhone|iPad|Android|mobile)\b.*$/im,
  /^\s*Le\s.{1,120}\ba écrit\s*:\s*$/im,
  /^\s*Am\s.{1,120}\bschrieb\s.+:\s*$/im,
]

export function stripQuotedReply(text: string): string {
  let cutAt = text.length

  for (const marker of QUOTE_MARKERS) {
    const match = marker.exec(text)
    if (match?.index !== undefined && match.index < cutAt) cutAt = match.index
  }

  let result = text.slice(0, cutAt)

  // Drop trailing '>' quote blocks that no marker introduced.
  const lines = result.split('\n')
  while (lines.length > 0 && /^\s*>/.test(lines[lines.length - 1]!)) lines.pop()
  result = lines.join('\n')

  // Trim a signature block, but only when meaningful text precedes it —
  // otherwise a short message that opens with '--' would be emptied.
  const signature = result.search(/^\s*--\s*$/m)
  if (signature > 40) result = result.slice(0, signature)

  return result.trim()
}

/** Truncate on a word boundary so the model never sees a severed word. */
export function truncate(text: string, max: number = MAX_BODY_CHARS): string {
  if (text.length <= max) return text
  const clipped = text.slice(0, max)
  const lastSpace = clipped.lastIndexOf(' ')
  // >= not >: with max=20 and the last space at exactly 16, a strict '>'
  // rejects a perfectly good boundary and severs the next word.
  return (lastSpace >= max * 0.8 ? clipped.slice(0, lastSpace) : clipped).trimEnd() + '…'
}

export type RawBodyPart = {
  mimeType: string
  /** Already base64url-decoded text. */
  text: string
}

/**
 * Choose the best body part and reduce it to classifier-ready text.
 *
 * Prefers text/plain: it needs no HTML parsing and is what the sender's mail
 * client considered the readable version.
 */
export function extractBodyText(parts: RawBodyPart[]): string {
  const plain = parts.find((part) => part.mimeType === 'text/plain' && part.text.trim())
  const html = parts.find((part) => part.mimeType === 'text/html' && part.text.trim())

  const raw = plain?.text ?? (html ? htmlToText(html.text) : '')
  return truncate(stripQuotedReply(raw))
}
