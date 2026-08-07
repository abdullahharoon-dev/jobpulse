import { describe, expect, it, vi } from 'vitest'

import type { GmailClient } from '@/lib/gmail/client'
import { BACKFILL_MESSAGE_CAP, enumerateMessages } from '@/lib/gmail/enumerate'

/**
 * Enumeration is tested against a fake Gmail client.
 *
 * These are the paths where a bug is silent and expensive: an expired cursor
 * handled as a hard error stops sync forever, and a cursor advanced past
 * unprocessed messages loses them permanently, because Gmail never mentions them
 * again.
 */

type FakeOptions = {
  historyPages?: Array<{
    history?: Array<{ messagesAdded?: Array<{ message?: { id?: string; labelIds?: string[] } }> }>
    historyId?: string
    nextPageToken?: string
  }>
  historyError?: unknown
  listPages?: Array<{ messages?: Array<{ id: string }>; nextPageToken?: string }>
  profileHistoryId?: string
}

function fakeGmail(options: FakeOptions) {
  const calls = {
    history: [] as Array<Record<string, unknown>>,
    list: [] as Array<Record<string, unknown>>,
    profile: 0,
  }

  let historyIndex = 0
  let listIndex = 0

  const client = {
    users: {
      getProfile: vi.fn(async () => {
        calls.profile += 1
        return { data: { historyId: options.profileHistoryId ?? 'profile-history-id' } }
      }),
      history: {
        list: vi.fn(async (params: Record<string, unknown>) => {
          calls.history.push(params)
          if (options.historyError) throw options.historyError
          const page = options.historyPages?.[historyIndex]
          historyIndex += 1
          return { data: page ?? {} }
        }),
      },
      messages: {
        list: vi.fn(async (params: Record<string, unknown>) => {
          calls.list.push(params)
          const page = options.listPages?.[listIndex]
          listIndex += 1
          return { data: page ?? {} }
        }),
      },
    },
  }

  return { gmail: client as unknown as GmailClient, calls }
}

const NOW = new Date('2026-08-06T12:00:00Z')

describe('first connect — backfill', () => {
  it('queries a 30-day window and flags the run as backfill', async () => {
    const { gmail, calls } = fakeGmail({
      listPages: [{ messages: [{ id: 'a' }, { id: 'b' }] }],
    })

    const result = await enumerateMessages(gmail, {
      historyId: null,
      lastSyncedAt: null,
      backfillCompleted: false,
      backfillDays: 30,
      now: NOW,
    })

    expect(result.mode).toBe('BACKFILL')
    expect(result.isBackfill).toBe(true)
    expect(result.messageIds).toEqual(['a', 'b'])

    // Epoch seconds, so there is no timezone ambiguity in the boundary.
    const expected = Math.floor((NOW.getTime() - 30 * 86_400_000) / 1000)
    expect(calls.list[0]!.q).toBe(`after:${expected}`)
  })

  it('takes its next cursor from the profile, not the query', async () => {
    // The profile's historyId means "the mailbox as of now", so the following
    // incremental run resumes exactly where the backfill stopped.
    const { gmail, calls } = fakeGmail({
      listPages: [{ messages: [{ id: 'a' }] }],
      profileHistoryId: 'fresh-cursor',
    })

    const result = await enumerateMessages(gmail, {
      historyId: null,
      lastSyncedAt: null,
      backfillCompleted: false,
      now: NOW,
    })

    expect(result.nextHistoryId).toBe('fresh-cursor')
    expect(calls.profile).toBe(1)
  })

  it('still backfills when a cursor exists but the backfill never finished', async () => {
    // An interrupted first import must not be skipped just because a cursor was
    // written before it completed.
    const { gmail } = fakeGmail({ listPages: [{ messages: [{ id: 'a' }] }] })

    const result = await enumerateMessages(gmail, {
      historyId: 'some-cursor',
      lastSyncedAt: new Date('2026-08-05T12:00:00Z'),
      backfillCompleted: false,
      now: NOW,
    })

    expect(result.mode).toBe('BACKFILL')
  })

  it('caps the first import and reports the truncation', async () => {
    // A very old mailbox would otherwise blow the function's time limit and
    // produce a review queue nobody would work through.
    const messages = Array.from({ length: 500 }, (_, index) => ({ id: `m${index}` }))
    const { gmail } = fakeGmail({
      listPages: [
        { messages: messages.slice(0, 500), nextPageToken: 'more' },
        { messages: messages.slice(0, 500), nextPageToken: 'more' },
      ],
    })

    const result = await enumerateMessages(gmail, {
      historyId: null,
      lastSyncedAt: null,
      backfillCompleted: false,
      now: NOW,
    })

    expect(result.messageIds.length).toBe(BACKFILL_MESSAGE_CAP)
    expect(result.truncated).toBe(true)
  })
})

describe('incremental — the normal path', () => {
  it('collects messageAdded ids from the history feed', async () => {
    const { gmail, calls } = fakeGmail({
      historyPages: [
        {
          history: [
            { messagesAdded: [{ message: { id: 'new-1' } }] },
            { messagesAdded: [{ message: { id: 'new-2' } }] },
          ],
          historyId: 'cursor-2',
        },
      ],
    })

    const result = await enumerateMessages(gmail, {
      historyId: 'cursor-1',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.mode).toBe('INCREMENTAL')
    expect(result.isBackfill).toBe(false)
    expect(result.messageIds).toEqual(['new-1', 'new-2'])
    expect(result.nextHistoryId).toBe('cursor-2')
    expect(calls.history[0]!.startHistoryId).toBe('cursor-1')
    expect(calls.history[0]!.historyTypes).toEqual(['messageAdded'])
  })

  it('deduplicates ids that appear in several history records', async () => {
    const { gmail } = fakeGmail({
      historyPages: [
        {
          history: [
            { messagesAdded: [{ message: { id: 'dup' } }] },
            { messagesAdded: [{ message: { id: 'dup' } }] },
          ],
          historyId: 'cursor-2',
        },
      ],
    })

    const result = await enumerateMessages(gmail, {
      historyId: 'cursor-1',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.messageIds).toEqual(['dup'])
  })

  it('skips the user’s own sent mail and drafts', async () => {
    const { gmail } = fakeGmail({
      historyPages: [
        {
          history: [
            {
              messagesAdded: [
                { message: { id: 'inbound' } },
                { message: { id: 'mine', labelIds: ['SENT'] } },
                { message: { id: 'draft', labelIds: ['DRAFT'] } },
              ],
            },
          ],
          historyId: 'cursor-2',
        },
      ],
    })

    const result = await enumerateMessages(gmail, {
      historyId: 'cursor-1',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.messageIds).toEqual(['inbound'])
  })

  it('follows history pagination', async () => {
    const { gmail } = fakeGmail({
      historyPages: [
        {
          history: [{ messagesAdded: [{ message: { id: 'p1' } }] }],
          nextPageToken: 'next',
          historyId: 'cursor-a',
        },
        { history: [{ messagesAdded: [{ message: { id: 'p2' } }] }], historyId: 'cursor-b' },
      ],
    })

    const result = await enumerateMessages(gmail, {
      historyId: 'cursor-1',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.messageIds).toEqual(['p1', 'p2'])
    expect(result.nextHistoryId).toBe('cursor-b')
  })

  it('returns an empty batch when nothing arrived', async () => {
    const { gmail } = fakeGmail({ historyPages: [{ history: [], historyId: 'cursor-2' }] })

    const result = await enumerateMessages(gmail, {
      historyId: 'cursor-1',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.messageIds).toEqual([])
    expect(result.nextHistoryId).toBe('cursor-2')
  })
})

describe('expired cursor — recovery, not failure', () => {
  it('falls back to a timestamp query on 404', async () => {
    // Google keeps ~1 week of history. Leaving the app idle for ten days expires
    // the cursor every time, so this path is routine.
    const { gmail, calls } = fakeGmail({
      historyError: { status: 404, message: 'Requested entity was not found' },
      listPages: [{ messages: [{ id: 'recovered' }] }],
      profileHistoryId: 'rebuilt-cursor',
    })

    const lastSyncedAt = new Date('2026-08-01T12:00:00Z')
    const result = await enumerateMessages(gmail, {
      historyId: 'stale-cursor',
      lastSyncedAt,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.mode).toBe('TIMESTAMP_FALLBACK')
    expect(result.isBackfill).toBe(false)
    expect(result.messageIds).toEqual(['recovered'])
    expect(result.nextHistoryId).toBe('rebuilt-cursor')

    // Overlaps a day before the last sync, so a message arriving during the gap
    // cannot fall between the two windows. Re-processing is free because
    // ProcessedMessage makes the pipeline idempotent.
    const expected = Math.floor((lastSyncedAt.getTime() - 86_400_000) / 1000)
    expect(calls.list[0]!.q).toBe(`after:${expected}`)
  })

  it('also recovers on 410', async () => {
    const { gmail } = fakeGmail({
      historyError: { status: 410, message: 'Gone' },
      listPages: [{ messages: [{ id: 'x' }] }],
    })

    const result = await enumerateMessages(gmail, {
      historyId: 'stale',
      lastSyncedAt: NOW,
      backfillCompleted: true,
      now: NOW,
    })

    expect(result.mode).toBe('TIMESTAMP_FALLBACK')
  })

  it('does NOT recover on an auth failure — that needs the user, not a retry', async () => {
    const { gmail } = fakeGmail({
      historyError: { status: 401, message: 'invalid_grant' },
    })

    await expect(
      enumerateMessages(gmail, {
        historyId: 'cursor',
        lastSyncedAt: NOW,
        backfillCompleted: true,
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 401 })
  })

  it('falls back to the full window when there is no last-synced timestamp', async () => {
    const { gmail, calls } = fakeGmail({
      historyError: { status: 404 },
      listPages: [{ messages: [{ id: 'x' }] }],
    })

    await enumerateMessages(gmail, {
      historyId: 'stale',
      lastSyncedAt: null,
      backfillCompleted: true,
      backfillDays: 30,
      now: NOW,
    })

    const expected = Math.floor((NOW.getTime() - 30 * 86_400_000) / 1000)
    expect(calls.list[0]!.q).toBe(`after:${expected}`)
  })
})
