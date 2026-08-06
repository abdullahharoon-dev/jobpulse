import { describe, expect, it, vi } from 'vitest'

import { isRetryableError, retryAfterMs, withRetry } from '@/lib/retry'

/** Deterministic options: no real waiting, no real randomness. */
const deterministic = {
  sleep: async () => {},
  random: () => 1,
  baseDelayMs: 100,
}

describe('isRetryableError', () => {
  it('retries rate limits and server errors', () => {
    for (const status of [408, 409, 429, 500, 502, 503, 529]) {
      expect(isRetryableError({ status }), String(status)).toBe(true)
    }
  })

  it('does not retry client errors the server will reject identically', () => {
    for (const status of [400, 401, 403, 404, 422]) {
      expect(isRetryableError({ status }), String(status)).toBe(false)
    }
  })

  it('retries errors with no status, which are transport failures', () => {
    expect(isRetryableError(new Error('ECONNRESET'))).toBe(true)
    expect(isRetryableError(null)).toBe(true)
  })
})

describe('withRetry', () => {
  it('returns the first successful result without sleeping', async () => {
    const sleep = vi.fn(async () => {})
    const operation = vi.fn(async () => 'ok')

    await expect(withRetry(operation, { ...deterministic, sleep })).resolves.toBe('ok')
    expect(operation).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries a transient failure and then succeeds', async () => {
    let calls = 0
    const operation = async () => {
      calls += 1
      if (calls < 3) throw { status: 503 }
      return 'recovered'
    }

    await expect(withRetry(operation, deterministic)).resolves.toBe('recovered')
    expect(calls).toBe(3)
  })

  it('gives up after the configured attempts', async () => {
    let calls = 0
    const operation = async () => {
      calls += 1
      throw { status: 500 }
    }

    // The ORIGINAL error is rethrown, not a wrapper. Wrapping would hide the
    // status code that callers branch on — which is what silently broke the
    // Gmail cursor-expiry recovery.
    await expect(withRetry(operation, { ...deterministic, attempts: 3 })).rejects.toMatchObject({
      status: 500,
    })
    expect(calls).toBe(3)
  })

  it('fails immediately on a non-retryable error', async () => {
    let calls = 0
    const operation = async () => {
      calls += 1
      throw { status: 400, message: 'bad request' }
    }

    await expect(withRetry(operation, deterministic)).rejects.toMatchObject({ status: 400 })
    // One attempt only — retrying a 400 would just waste the cron's budget.
    expect(calls).toBe(1)
  })

  it('rethrows the identical error object, so status-code branching still works', async () => {
    // Regression guard. lib/gmail/enumerate.ts detects an expired Gmail cursor by
    // reading error.status; if retry wrapped the error, that check would never
    // match and sync would break permanently after a week of inactivity.
    const original = { status: 404, message: 'Requested entity was not found' }
    try {
      await withRetry(
        async () => {
          throw original
        },
        { ...deterministic, attempts: 2 },
      )
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBe(original)
    }
  })

  it('backs off exponentially, capped at maxDelayMs', async () => {
    const delays: number[] = []
    const operation = async () => {
      throw { status: 500 }
    }

    await withRetry(operation, {
      attempts: 5,
      baseDelayMs: 100,
      maxDelayMs: 400,
      random: () => 1, // full jitter at its maximum, so delays are the cap itself
      sleep: async (ms) => {
        delays.push(ms)
      },
    }).catch(() => {})

    // 100, 200, 400, then capped at 400
    expect(delays).toEqual([100, 200, 400, 400])
  })

  it('applies jitter rather than a fixed backoff', async () => {
    // Without jitter, a batch of retries fires in synchronised waves.
    const delays: number[] = []
    await withRetry(
      async () => {
        throw { status: 500 }
      },
      {
        attempts: 3,
        baseDelayMs: 1000,
        random: () => 0.25,
        sleep: async (ms) => {
          delays.push(ms)
        },
      },
    ).catch(() => {})

    expect(delays).toEqual([250, 500])
  })

  it('reports each retry so the sync can log why it is slow', async () => {
    const onRetry = vi.fn()
    await withRetry(
      async () => {
        throw { status: 500 }
      },
      { ...deterministic, attempts: 3, onRetry },
    ).catch(() => {})

    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry.mock.calls[0]![1]).toBe(1)
  })
})

describe('honouring Retry-After', () => {
  it('reads retry-after-ms, retry-after seconds, and the message text', () => {
    expect(retryAfterMs({ headers: { 'retry-after-ms': '1500' } })).toBe(1500)
    expect(retryAfterMs({ headers: { 'retry-after': '30' } })).toBe(30_000)
    expect(
      retryAfterMs(Object.assign(new Error('Rate limit reached. Please try again in 24.5s'), {})),
    ).toBe(24_500)
  })

  it('returns null when the server said nothing useful', () => {
    expect(retryAfterMs({ headers: {} })).toBeNull()
    expect(retryAfterMs(new Error('boom'))).toBeNull()
  })

  it('waits what the server asked, even beyond maxDelayMs', () => {
    // maxDelayMs bounds OUR guessing, not the server's requirement. Capping a
    // 30s rate-limit window to 10s just burns an attempt retrying too early —
    // which is exactly how a batch loses messages to a token-per-minute limit.
    const delays: number[] = []
    return withRetry(
      async () => {
        throw { status: 429, headers: { 'retry-after': '30' } }
      },
      {
        attempts: 2,
        maxDelayMs: 10_000,
        sleep: async (ms) => {
          delays.push(ms)
        },
      },
    ).catch(() => {
      expect(delays[0]).toBeGreaterThan(10_000)
      expect(delays[0]).toBeLessThanOrEqual(31_000)
    })
  })

  it('still applies a hard ceiling to an absurd Retry-After', () => {
    const delays: number[] = []
    return withRetry(
      async () => {
        throw { status: 429, headers: { 'retry-after': '86400' } }
      },
      {
        attempts: 2,
        hardCapMs: 65_000,
        sleep: async (ms) => {
          delays.push(ms)
        },
      },
    ).catch(() => {
      expect(delays[0]).toBe(65_000)
    })
  })
})
