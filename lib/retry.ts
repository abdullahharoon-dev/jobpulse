/**
 * Retry with exponential backoff and jitter.
 *
 * Shared by the Gmail and Anthropic call sites. Jitter matters more than it
 * looks: a cron that wakes every 20 minutes and processes a batch will retry
 * many messages at once, and without jitter every one of them backs off on the
 * same schedule and hammers the API in synchronised waves.
 */

export type RetryOptions = {
  attempts?: number
  /** First delay, doubled each attempt. */
  baseDelayMs?: number
  maxDelayMs?: number
  /** Absolute ceiling, including a server-requested wait. */
  hardCapMs?: number
  /** Return false to fail immediately — e.g. a 400 that will never succeed. */
  isRetryable?: (error: unknown) => boolean
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void
  /** Injectable for tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>
  /** Injectable for tests; defaults to Math.random. */
  random?: () => number
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Honour the server's own Retry-After when it sends one.
 *
 * A rate limiter knows exactly how long its window has left; guessing with
 * exponential backoff means either waiting too long or — far worse — retrying
 * too early and burning an attempt for nothing. A token-per-minute limit can ask
 * for 30s or more, which a capped exponential backoff will never reach.
 *
 * Returns null when the server said nothing useful.
 */
export function retryAfterMs(error: unknown): number | null {
  const headers = (error as { headers?: Record<string, string> | Headers } | null)?.headers

  // Headers when present, but never return early on their absence — the message
  // fallback below is the only signal some providers give.
  if (headers) {
    const read = (name: string): string | undefined =>
      typeof (headers as Headers).get === 'function'
        ? ((headers as Headers).get(name) ?? undefined)
        : (headers as Record<string, string>)[name]

    const ms = read('retry-after-ms')
    if (ms && Number.isFinite(Number(ms))) return Number(ms)

    const seconds = read('retry-after')
    if (seconds && Number.isFinite(Number(seconds))) return Number(seconds) * 1000
  }

  // Some providers put the wait only in the message: "try again in 24.5s".
  const message = error instanceof Error ? error.message : String(error)
  const spelled = message.match(/try again in ([0-9.]+)\s*s/i)
  if (spelled?.[1]) return Math.ceil(Number(spelled[1]) * 1000)

  return null
}

/**
 * Retry 429s, 5xx and transport errors. A 4xx other than 429 is a request the
 * server will reject identically next time, so retrying it just wastes the
 * cron's budget.
 */
export function isRetryableError(error: unknown): boolean {
  const status = (error as { status?: number; statusCode?: number } | null)?.status ??
    (error as { statusCode?: number } | null)?.statusCode

  if (typeof status === 'number') {
    if (status === 408 || status === 409 || status === 429) return true
    return status >= 500
  }

  // No status: almost certainly a network/DNS/socket failure, which is transient.
  return true
}

/**
 * Note there is deliberately no wrapper error type here.
 *
 * An earlier version threw a `RetryExhaustedError` wrapping the cause, which
 * silently broke the caller: `isHistoryExpired()` branches on HTTP status to
 * detect an expired Gmail cursor, and wrapping hid the 404 so the recovery path
 * never ran — sync would have died permanently after a week of inactivity.
 *
 * Retry is plumbing. It must be transparent to the errors passing through it, so
 * the original error is always rethrown unchanged. Use `onRetry` if you need to
 * observe that retries happened.
 */

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 500,
    maxDelayMs = 10_000,
    hardCapMs = 65_000,
    isRetryable = isRetryableError,
    onRetry,
    sleep = defaultSleep,
    random = Math.random,
  } = options

  let lastError: unknown

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      lastError = error

      if (attempt === attempts || !isRetryable(error)) break

      // Prefer the server's instruction over our guess. Allowed to exceed
      // maxDelayMs, which bounds OUR guessing, not the server's requirement —
      // capping a 30s rate-limit window to 10s just wastes an attempt.
      const serverWait = retryAfterMs(error)

      // Full jitter: a random point in [0, cappedDelay] rather than a fixed
      // backoff, so concurrent retries spread out instead of colliding.
      const capped = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs)
      const delay =
        serverWait === null
          ? Math.round(random() * capped)
          : Math.min(serverWait + 250, hardCapMs)

      onRetry?.(error, attempt, delay)
      await sleep(delay)
    }
  }

  // Rethrow the original, unchanged — status codes and error shape intact.
  throw lastError
}
