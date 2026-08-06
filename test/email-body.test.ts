import { describe, expect, it } from 'vitest'

import {
  MAX_BODY_CHARS,
  extractBodyText,
  htmlToText,
  stripQuotedReply,
  truncate,
} from '@/lib/email-body'

describe('htmlToText', () => {
  it('converts block elements to line breaks', () => {
    expect(htmlToText('<p>Hello</p><p>World</p>')).toBe('Hello\nWorld')
    expect(htmlToText('One<br>Two')).toBe('One\nTwo')
  })

  it('drops script and style content entirely', () => {
    const html = '<style>.a{color:red}</style><p>Real text</p><script>alert(1)</script>'
    const text = htmlToText(html)
    expect(text).toContain('Real text')
    expect(text).not.toContain('color:red')
    expect(text).not.toContain('alert')
  })

  it('decodes named, decimal and hex entities', () => {
    expect(htmlToText('<p>Tom &amp; Jerry</p>')).toBe('Tom & Jerry')
    expect(htmlToText('<p>caf&#233;</p>')).toBe('café')
    expect(htmlToText('<p>caf&#xe9;</p>')).toBe('café')
    expect(htmlToText('<p>a&nbsp;b</p>')).toBe('a b')
  })

  it('leaves an unknown entity alone rather than mangling it', () => {
    expect(htmlToText('<p>&notarealentity;</p>')).toContain('&notarealentity;')
  })

  it('collapses runs of blank lines', () => {
    expect(htmlToText('<p>A</p><p></p><p></p><p>B</p>')).toBe('A\n\nB')
  })
})

describe('stripQuotedReply', () => {
  it('cuts at an "On … wrote:" attribution', () => {
    const text = `Thanks, that works.\n\nOn Mon, 3 Aug 2026 at 09:14, Dana <dana@x.com> wrote:\n> Are you free?`
    expect(stripQuotedReply(text)).toBe('Thanks, that works.')
  })

  it('cuts at an Outlook original-message divider', () => {
    const text = `My reply here.\n\n-----Original Message-----\nFrom: someone\nOld content`
    expect(stripQuotedReply(text)).toBe('My reply here.')
  })

  it('cuts at a forwarded From: header block', () => {
    const text = `See below.\n\nFrom: Dana <dana@x.com>\nSent: Monday\nTo: me`
    expect(stripQuotedReply(text)).toBe('See below.')
  })

  it('cuts at non-English attributions', () => {
    expect(stripQuotedReply('Merci.\n\nLe 3 août 2026, Dana a écrit :\n> ...')).toBe('Merci.')
    expect(stripQuotedReply('Danke.\n\nAm 03.08.2026 schrieb Dana:\n> ...')).toBe('Danke.')
  })

  it('removes trailing > quote blocks with no attribution line', () => {
    expect(stripQuotedReply('New text\n> old\n> older')).toBe('New text')
  })

  it('strips a signature but only when real text precedes it', () => {
    const withSignature = `Thanks very much for the update, I will take a look this evening.\n--\nDana Reyes\nTechCorp`
    expect(stripQuotedReply(withSignature)).not.toContain('Dana Reyes')

    // A short message opening with '--' must not be emptied.
    const shortMessage = '--\nok'
    expect(stripQuotedReply(shortMessage)).toContain('ok')
  })

  it('is a no-op on a message with no quoted content', () => {
    const clean = 'Hi Burhan,\n\nWe would like to invite you to interview.\n\nBest,\nDana'
    expect(stripQuotedReply(clean)).toBe(clean)
  })

  it('keeps the newest reply when several markers appear', () => {
    // Cuts at the FIRST marker, so nested history cannot leak through and give
    // the model contradictory evidence in one blob.
    const text = `Latest reply.\n\nOn Tue, Dana wrote:\n> On Mon, Sam wrote:\n>> original`
    expect(stripQuotedReply(text)).toBe('Latest reply.')
  })
})

describe('truncate', () => {
  it('leaves short text untouched', () => {
    expect(truncate('short', 100)).toBe('short')
  })

  it('cuts on a word boundary and marks the elision', () => {
    const text = 'alpha beta gamma delta epsilon zeta eta theta'
    const result = truncate(text, 20)

    expect(result.length).toBeLessThanOrEqual(21)
    expect(result.endsWith('…')).toBe(true)

    // The real invariant: the kept text is a prefix of the original that ends
    // where a word ends — so no word is severed. (Asserting the last character
    // isn't a letter would be wrong; a clean cut ends on one.)
    const kept = result.slice(0, -1)
    expect(text.startsWith(kept)).toBe(true)
    const nextChar = text.charAt(kept.length)
    expect(nextChar === '' || nextChar === ' ').toBe(true)
  })

  it('still truncates when there is no space to break on', () => {
    const result = truncate('a'.repeat(100), 10)
    expect(result.length).toBeLessThanOrEqual(11)
  })

  it('defaults to the documented cap', () => {
    expect(truncate('x'.repeat(MAX_BODY_CHARS + 500)).length).toBeLessThanOrEqual(
      MAX_BODY_CHARS + 1,
    )
  })
})

describe('extractBodyText', () => {
  it('prefers text/plain over text/html', () => {
    const result = extractBodyText([
      { mimeType: 'text/html', text: '<p>HTML version</p>' },
      { mimeType: 'text/plain', text: 'Plain version' },
    ])
    expect(result).toBe('Plain version')
  })

  it('falls back to converted HTML when no plain part exists', () => {
    const result = extractBodyText([{ mimeType: 'text/html', text: '<p>Only HTML</p>' }])
    expect(result).toBe('Only HTML')
  })

  it('ignores an empty plain part in favour of a real HTML one', () => {
    const result = extractBodyText([
      { mimeType: 'text/plain', text: '   ' },
      { mimeType: 'text/html', text: '<p>Real content</p>' },
    ])
    expect(result).toBe('Real content')
  })

  it('strips quotes and truncates in one pass', () => {
    const long = 'word '.repeat(2000)
    const result = extractBodyText([
      { mimeType: 'text/plain', text: `${long}\n\nOn Mon, Dana wrote:\n> old` },
    ])
    expect(result).not.toContain('Dana wrote')
    expect(result.length).toBeLessThanOrEqual(MAX_BODY_CHARS + 1)
  })

  it('returns empty string for no usable parts', () => {
    expect(extractBodyText([])).toBe('')
    expect(extractBodyText([{ mimeType: 'application/pdf', text: 'binary' }])).toBe('')
  })
})
