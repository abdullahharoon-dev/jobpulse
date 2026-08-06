import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  extractJsonObject,
  extractionSchema,
  relevanceSchema,
} from '@/lib/classify/prompts'
import {
  CLIENT_MAX_RETRIES,
  CLIENT_TIMEOUT_MS,
  LOCAL_CLIENT_TIMEOUT_MS,
  PRESETS,
  configuredProvider,
  resetClassifier,
} from '@/lib/classify/providers'

/**
 * Provider selection and response salvaging.
 *
 * No network here — the model call itself is exercised by
 * `npm run check:classifier`, which needs a real key. What is worth unit-testing
 * is the logic that decides WHICH provider runs, and the salvage path that the
 * Hugging Face route depends on when a model wraps its JSON in prose.
 */

const KEYS = [
  'CLASSIFIER_PROVIDER',
  'CLASSIFIER_MODEL',
  'CLASSIFIER_BASE_URL',
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'CEREBRAS_API_KEY',
  'OPENROUTER_API_KEY',
  'HF_TOKEN',
  'HF_MODEL',
  'ANTHROPIC_API_KEY',
] as const
let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = {}
  for (const key of KEYS) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
  resetClassifier()
})

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
  resetClassifier()
})

describe('provider selection', () => {
  it('returns null when nothing is configured', () => {
    expect(configuredProvider()).toBeNull()
  })

  it('auto-detects each provider from its own key', () => {
    const cases: Array<[string, string]> = [
      ['GEMINI_API_KEY', 'gemini'],
      ['GROQ_API_KEY', 'groq'],
      ['CEREBRAS_API_KEY', 'cerebras'],
      ['OPENROUTER_API_KEY', 'openrouter'],
      ['HF_TOKEN', 'huggingface'],
    ]

    for (const [envVar, expected] of cases) {
      for (const key of KEYS) delete process.env[key]
      process.env[envVar] = 'test-key'
      expect(configuredProvider(), envVar).toBe(expected)
    }
  })

  it('auto-detects Anthropic from ANTHROPIC_API_KEY', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-xxx'
    expect(configuredProvider()).toBe('anthropic')
  })

  it('prefers the free options over Anthropic when several keys are present', () => {
    process.env.GEMINI_API_KEY = 'g_xxx'
    process.env.HF_TOKEN = 'hf_xxx'
    process.env.ANTHROPIC_API_KEY = 'sk-ant-xxx'
    expect(configuredProvider()).toBe('gemini')
  })

  it('never auto-selects Ollama, which needs no key', () => {
    // Detection is key-based, so a machine that merely happens to run Ollama
    // must not silently hijack the pipeline. It has to be chosen explicitly.
    expect(configuredProvider()).toBeNull()
    process.env.CLASSIFIER_PROVIDER = 'ollama'
    expect(configuredProvider()).toBe('ollama')
  })

  it('lets CLASSIFIER_PROVIDER override auto-detection', () => {
    process.env.GEMINI_API_KEY = 'g_xxx'
    process.env.ANTHROPIC_API_KEY = 'sk-ant-xxx'
    process.env.CLASSIFIER_PROVIDER = 'anthropic'
    expect(configuredProvider()).toBe('anthropic')
  })

  it('accepts the override case-insensitively and trimmed', () => {
    process.env.CLASSIFIER_PROVIDER = '  GEMINI  '
    expect(configuredProvider()).toBe('gemini')
  })

  it('ignores an unrecognised override and falls back to auto-detection', () => {
    process.env.CLASSIFIER_PROVIDER = 'openai'
    process.env.HF_TOKEN = 'hf_xxx'
    expect(configuredProvider()).toBe('huggingface')
  })

  it('every preset declares the fields the selection logic relies on', () => {
    for (const [name, preset] of Object.entries(PRESETS)) {
      expect(preset.baseURL, name).toMatch(/^https?:\/\//)
      expect(preset.defaultModel.length, name).toBeGreaterThan(0)
      expect(['json_schema', 'json_object', 'none'], name).toContain(preset.jsonMode)
      expect(preset.signupUrl, name).toMatch(/^https:\/\//)
    }
  })

  it('returns null for an unrecognised override with no keys', () => {
    process.env.CLASSIFIER_PROVIDER = 'nonsense'
    expect(configuredProvider()).toBeNull()
  })
})

describe('extractJsonObject', () => {
  it('parses clean JSON', () => {
    expect(extractJsonObject('{"relevant":true}')).toEqual({ relevant: true })
  })

  it('tolerates surrounding whitespace', () => {
    expect(extractJsonObject('\n  {"relevant":false}  \n')).toEqual({ relevant: false })
  })

  it('unwraps a markdown fence', () => {
    // Common with instruct models that were trained to format answers.
    expect(extractJsonObject('```json\n{"relevant":true}\n```')).toEqual({ relevant: true })
    expect(extractJsonObject('```\n{"relevant":true}\n```')).toEqual({ relevant: true })
  })

  it('strips a reasoning-model <think> block', () => {
    const response = '<think>The email mentions an interview…</think>\n{"relevant":true}'
    expect(extractJsonObject(response)).toEqual({ relevant: true })
  })

  it('handles a think block AND a fence together', () => {
    const response = '<think>reasoning</think>\n```json\n{"relevant":true}\n```'
    expect(extractJsonObject(response)).toEqual({ relevant: true })
  })

  it('salvages JSON surrounded by prose', () => {
    const response = 'Here is the result:\n{"relevant": true}\nHope that helps!'
    expect(extractJsonObject(response)).toEqual({ relevant: true })
  })

  it('handles nested objects when salvaging by brace span', () => {
    const response = 'Result: {"category":"REJECTION","meta":{"nested":1}} done'
    expect(extractJsonObject(response)).toEqual({
      category: 'REJECTION',
      meta: { nested: 1 },
    })
  })

  it('throws when there is no JSON at all', () => {
    expect(() => extractJsonObject('I cannot help with that.')).toThrow(/no JSON object/i)
  })
})

describe('schemas reject malformed model output', () => {
  it('accepts a valid extraction', () => {
    const parsed = extractionSchema.parse({
      category: 'REJECTION',
      company: 'TechCorp',
      jobTitle: 'Engineer',
      confidence: 0.9,
    })
    expect(parsed.category).toBe('REJECTION')
  })

  it('rejects an invented category', () => {
    // The salvage path means a model can return anything; Zod is the gate that
    // stops a bogus category reaching the transition rules.
    expect(() =>
      extractionSchema.parse({
        category: 'MAYBE_REJECTED',
        company: 'X',
        jobTitle: null,
        confidence: 0.5,
      }),
    ).toThrow()
  })

  it('rejects confidence outside 0..1', () => {
    for (const confidence of [-0.1, 1.5, 42]) {
      expect(() =>
        extractionSchema.parse({
          category: 'OFFER',
          company: 'X',
          jobTitle: null,
          confidence,
        }),
      ).toThrow()
    }
  })

  it('requires company and jobTitle keys to be present, even if null', () => {
    expect(() => extractionSchema.parse({ category: 'OFFER', confidence: 0.9 })).toThrow()
  })

  it('rejects a non-boolean relevance', () => {
    expect(() => relevanceSchema.parse({ relevant: 'yes' })).toThrow()
  })
})

describe('client tuning (regression guards)', () => {
  it('leaves retry to lib/retry.ts, not the SDK', () => {
    // The SDKs retry twice by default. Left on, that compounds with withRetry's
    // three attempts to as many as nine requests per logical call — enough to
    // trip a free tier's per-minute cap while looking like a single call.
    expect(CLIENT_MAX_RETRIES).toBe(0)
  })

  it('times out well inside the cron budget', () => {
    // app/api/cron/sync/route.ts sets maxDuration = 300s. An SDK default of 600s
    // would let one hung request outlive the function that made it, killing the
    // batch with nothing recorded.
    const CRON_MAX_DURATION_MS = 300_000
    expect(CLIENT_TIMEOUT_MS).toBeLessThan(CRON_MAX_DURATION_MS)
    // …and still generous for a classification call.
    expect(CLIENT_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000)
  })
})

describe('local endpoints get a longer timeout', () => {
  it('allows for a cold model load, but stays inside the cron budget', () => {
    // An 8B model loading into memory can take tens of seconds before it emits a
    // single token, which would trip the remote-appropriate 60s ceiling.
    expect(LOCAL_CLIENT_TIMEOUT_MS).toBeGreaterThan(CLIENT_TIMEOUT_MS)
    expect(LOCAL_CLIENT_TIMEOUT_MS).toBeLessThan(300_000)
  })
})
