import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import OpenAI from 'openai'
import { zodResponseFormat } from 'openai/helpers/zod'

import {
  STAGE_A_SYSTEM,
  STAGE_B_SYSTEM,
  extractJsonObject,
  extractionSchema,
  relevanceSchema,
  stageAUserMessage,
  stageBUserMessage,
  type ExtractionResult,
  type RelevanceResult,
} from '@/lib/classify/prompts'
import { withRetry } from '@/lib/retry'

type ZodSchema = typeof relevanceSchema | typeof extractionSchema

/**
 * Classification providers.
 *
 * Almost every option worth using speaks the OpenAI chat-completions dialect, so
 * there is ONE implementation for all of them, parameterised by base URL. Only
 * Anthropic needs its own, because it uses a different SDK.
 *
 * Switching provider is two env vars and no code change.
 */

export type Classifier = {
  readonly provider: ProviderName
  readonly model: string
  readonly endpoint: string
  /** How output is constrained. Reflects any runtime downgrade. */
  readonly jsonMode: () => JsonMode
  classifyRelevance(input: { from: string; subject: string; snippet: string }): Promise<RelevanceResult>
  classifyEmail(input: { from: string; subject: string; body: string }): Promise<ExtractionResult>
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export type JsonMode = 'json_schema' | 'json_object' | 'none'

/** Strict to lenient. A rejected mode falls to the next one. */
const JSON_MODE_ORDER: JsonMode[] = ['json_schema', 'json_object', 'none']

type Preset = {
  label: string
  baseURL: string
  /** Env var holding the key. Null for local servers that need none. */
  keyEnv: string | null
  defaultModel: string
  /**
   * Strictest response_format this endpoint is expected to accept.
   *
   *   json_schema  — the API constrains output to the schema
   *   json_object  — the API guarantees valid JSON, but not the shape
   *   none         — nothing enforced; the prompt asks and we validate
   *
   * Only a STARTING POINT. Support varies per model within a provider, so a
   * rejected format downgrades automatically at runtime.
   */
  jsonMode: JsonMode
  /** Shown when the key is missing. */
  signupUrl: string
  cost: string
}

export const PRESETS = {
  /**
   * Google AI Studio. Generous free tier and real schema enforcement, which
   * makes it the best free option for this pipeline.
   */
  gemini: {
    label: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    keyEnv: 'GEMINI_API_KEY',
    // Broadly free-tier eligible. Newer flagship models are often paid-only, and
    // present as a 429 with "limit: 0" rather than a clear "not available on your
    // plan" — so the safe default is a model the free tier definitely covers.
    defaultModel: 'gemini-2.0-flash',
    jsonMode: 'json_schema',
    signupUrl: 'https://aistudio.google.com/apikey',
    cost: 'free tier',
  },

  /** Very fast, free tier. JSON mode rather than full schema enforcement. */
  groq: {
    label: 'Groq',
    baseURL: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    defaultModel: 'llama-3.3-70b-versatile',
    // llama-3.3-70b-versatile rejects json_schema; json_object works.
    jsonMode: 'json_object',
    signupUrl: 'https://console.groq.com/keys',
    cost: 'free tier',
  },

  /**
   * Local models. Unlimited and offline — nothing leaves the machine, which sits
   * particularly well with an app whose selling point is not storing your email.
   */
  ollama: {
    label: 'Ollama (local)',
    baseURL: 'http://localhost:11434/v1',
    keyEnv: null,
    defaultModel: 'llama3.1:8b',
    jsonMode: 'json_schema',
    signupUrl: 'https://ollama.com/download',
    cost: 'free, unlimited, runs on your machine',
  },

  huggingface: {
    label: 'Hugging Face',
    baseURL: 'https://router.huggingface.co/v1',
    keyEnv: 'HF_TOKEN',
    defaultModel: 'Qwen/Qwen3-32B',
    jsonMode: 'json_schema',
    signupUrl: 'https://huggingface.co/settings/tokens',
    cost: 'small monthly credit, then paid',
  },

  cerebras: {
    label: 'Cerebras',
    baseURL: 'https://api.cerebras.ai/v1',
    keyEnv: 'CEREBRAS_API_KEY',
    defaultModel: 'llama-3.3-70b',
    jsonMode: 'json_schema',
    signupUrl: 'https://cloud.cerebras.ai',
    cost: 'free tier',
  },

  openrouter: {
    label: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    jsonMode: 'json_object',
    signupUrl: 'https://openrouter.ai/keys',
    cost: 'some models free',
  },
} as const satisfies Record<string, Preset>

export type OpenAICompatibleProvider = keyof typeof PRESETS
export type ProviderName = OpenAICompatibleProvider | 'anthropic'

/** Order auto-detection checks keys in — cheapest and easiest first. */
const DETECTION_ORDER: OpenAICompatibleProvider[] = [
  'gemini',
  'groq',
  'cerebras',
  'openrouter',
  'huggingface',
]

function isProviderName(value: string): value is ProviderName {
  return value === 'anthropic' || value in PRESETS
}

/**
 * Client tuning shared by both providers.
 *
 * maxRetries: 0 — the SDKs retry twice by DEFAULT, which compounds with
 * withRetry's own attempts to as many as nine requests per logical call. That
 * triples the pressure on a rate-limited free tier while looking like one call,
 * and it is why a free-tier key can trip its per-minute cap almost immediately.
 * Retry lives in exactly one place: lib/retry.ts.
 *
 * timeout — the SDK default is 600_000ms, but the cron route's maxDuration is
 * 300s. A single hung request would therefore outlive the function that made it,
 * killing the batch with nothing recorded. 60s is far more than a classification
 * needs and leaves the batch room to finish.
 */
export const CLIENT_TIMEOUT_MS = 60_000

/**
 * Local models get longer, because the FIRST request also pays for loading the
 * weights into memory — tens of seconds for an 8B model on a cold start, before
 * a single token is generated. Still well inside the cron's 300s budget.
 */
export const LOCAL_CLIENT_TIMEOUT_MS = 120_000
export const CLIENT_MAX_RETRIES = 0

// ---------------------------------------------------------------------------
// OpenAI-compatible implementation
// ---------------------------------------------------------------------------

export function openAICompatibleClassifier(name: OpenAICompatibleProvider): Classifier {
  const preset = PRESETS[name]

  let apiKey = 'not-needed'
  if (preset.keyEnv) {
    const value = process.env[preset.keyEnv]
    if (!value) {
      throw new Error(
        `${preset.keyEnv} is not set for provider "${name}". Get a key at ${preset.signupUrl}`,
      )
    }
    apiKey = value
  }

  // CLASSIFIER_MODEL overrides for any provider; HF_MODEL kept for compatibility
  // with the earlier Hugging-Face-only setup.
  const requestedModel =
    process.env.CLASSIFIER_MODEL ||
    (name === 'huggingface' ? process.env.HF_MODEL : undefined) ||
    preset.defaultModel

  // Catch the easy mix-up: CLASSIFIER_PROVIDER and CLASSIFIER_MODEL sit next to
  // each other and look alike, so a provider name lands in the model slot and the
  // request goes to the WRONG provider asking for a model named after the right
  // one. The upstream error ("model 'gemini' does not exist") points nowhere near
  // the actual mistake.
  if (isProviderName(requestedModel.trim().toLowerCase())) {
    throw new Error(
      `CLASSIFIER_MODEL is set to "${requestedModel}", which is a provider name, not a model. ` +
        `Did you mean CLASSIFIER_PROVIDER="${requestedModel}"? ` +
        `Leave CLASSIFIER_MODEL empty to use ${name}'s default (${preset.defaultModel}).`,
    )
  }

  const model = requestedModel

  const baseURL = process.env.CLASSIFIER_BASE_URL || preset.baseURL
  const isLocalEndpoint = /localhost|127\.0\.0\.1/.test(baseURL)
  const client = new OpenAI({
    baseURL,
    apiKey,
    maxRetries: CLIENT_MAX_RETRIES,
    timeout: isLocalEndpoint ? LOCAL_CLIENT_TIMEOUT_MS : CLIENT_TIMEOUT_MS,
  })

  // Current mode for this client. Starts at the preset and only ever relaxes, so
  // one rejection is paid for once rather than on every subsequent call.
  let mode: JsonMode = PRESETS[name].jsonMode

  /** True when a 400 is specifically about response_format being unsupported. */
  function isUnsupportedFormat(error: unknown): boolean {
    const status = (error as { status?: number } | null)?.status
    if (status !== 400) return false
    const message = error instanceof Error ? error.message : String(error)
    return /response.?format|json_schema|json_object|structured output/i.test(message)
  }

  function formatFor(schema: ZodSchema, schemaName: string) {
    if (mode === 'json_schema') return zodResponseFormat(schema, schemaName)
    if (mode === 'json_object') return { type: 'json_object' as const }
    return undefined
  }

  /**
   * Request the most constrained output this endpoint will accept, then verify.
   *
   * Support varies per MODEL, not just per provider — Groq accepts json_schema on
   * some models and rejects it on llama-3.3-70b-versatile — so rather than
   * maintain a matrix that silently rots, an unsupported format downgrades one
   * level and retries. The prompts already ask for JSON explicitly, so the
   * weakest mode still works.
   *
   * The Zod parse is the real gate either way: below json_schema the model can
   * return well-formed JSON with an invented category, and this is what stops
   * that reaching the transition rules.
   */
  async function complete<T>(args: {
    system: string
    user: string
    schema: ZodSchema
    schemaName: string
    maxTokens: number
  }): Promise<T> {
    for (;;) {
      try {
        const response = await client.chat.completions.create({
          model,
          messages: [
            { role: 'system', content: args.system },
            { role: 'user', content: args.user },
          ],
          max_tokens: args.maxTokens,
          // Extraction, not writing.
          temperature: 0,
          ...(formatFor(args.schema, args.schemaName)
            ? { response_format: formatFor(args.schema, args.schemaName) }
            : {}),
        })

        const content = response.choices[0]?.message?.content
        if (!content) throw new Error(`${args.schemaName}: model returned empty content`)

        return args.schema.parse(extractJsonObject(content)) as T
      } catch (error) {
        const next = JSON_MODE_ORDER[JSON_MODE_ORDER.indexOf(mode) + 1]
        if (!isUnsupportedFormat(error) || !next) throw error
        mode = next
      }
    }
  }

  /**
   * Turn a connection failure against a local endpoint into an instruction.
   *
   * A locally-hosted model that is simply not running produces a bare
   * "Connection error", which reads like a bug in this app rather than a service
   * the user needs to start.
   */
  function explain(error: unknown): unknown {
    const isLocal = isLocalEndpoint
    const message = error instanceof Error ? error.message : String(error)
    const looksLikeConnectionFailure =
      /ECONNREFUSED|fetch failed|Connection error|socket hang up/i.test(message)

    if (isLocal && looksLikeConnectionFailure) {
      return new Error(
        `Cannot reach ${preset.label} at ${baseURL}. ` +
          (name === 'ollama'
            ? `Start it with:  ollama serve    (and make sure the model is pulled:  ollama pull ${model})`
            : 'Is the local server running?'),
      )
    }
    return error
  }

  const run = <T>(operation: () => Promise<T>) =>
    withRetry(async () => {
      try {
        return await operation()
      } catch (error) {
        throw explain(error)
      }
    })

  return {
    provider: name,
    model,
    endpoint: baseURL,
    jsonMode: () => mode,

    classifyRelevance: (input) =>
      run(() =>
        complete<RelevanceResult>({
          system: STAGE_A_SYSTEM,
          user: stageAUserMessage(input),
          schema: relevanceSchema,
          schemaName: 'relevance',
          // Generous, because a reasoning model spends tokens before answering.
          maxTokens: 2048,
        }),
      ),

    classifyEmail: (input) =>
      run(() =>
        complete<ExtractionResult>({
          system: STAGE_B_SYSTEM,
          user: stageBUserMessage(input),
          schema: extractionSchema,
          schemaName: 'extraction',
          maxTokens: 4096,
        }),
      ),
  }
}

// ---------------------------------------------------------------------------
// Anthropic
// ---------------------------------------------------------------------------

/**
 * Claude Haiku 4.5.
 *
 * Two constraints that 400 if ignored, because this model predates both
 * parameters: do NOT send `output_config.effort`, and do NOT send `thinking`.
 */
const ANTHROPIC_MODEL = 'claude-haiku-4-5'

export function anthropicClassifier(): Classifier {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set. Get a key at https://console.anthropic.com/settings/keys',
    )
  }
  const client = new Anthropic({
    maxRetries: CLIENT_MAX_RETRIES,
    timeout: CLIENT_TIMEOUT_MS,
  })
  const model = process.env.CLASSIFIER_MODEL || ANTHROPIC_MODEL

  return {
    provider: 'anthropic',
    model,
    endpoint: 'https://api.anthropic.com',
    // Structured outputs genuinely constrain the response here.
    jsonMode: () => 'json_schema' as const,

    classifyRelevance: (input) =>
      withRetry(async () => {
        const response = await client.messages.parse({
          model,
          max_tokens: 64,
          system: STAGE_A_SYSTEM,
          output_config: { format: zodOutputFormat(relevanceSchema) },
          messages: [{ role: 'user', content: stageAUserMessage(input) }],
        })
        if (!response.parsed_output) throw new Error('Stage A returned no parsed output')
        return response.parsed_output
      }),

    classifyEmail: (input) =>
      withRetry(async () => {
        const response = await client.messages.parse({
          model,
          max_tokens: 512,
          system: STAGE_B_SYSTEM,
          output_config: { format: zodOutputFormat(extractionSchema) },
          messages: [{ role: 'user', content: stageBUserMessage(input) }],
        })
        if (!response.parsed_output) throw new Error('Stage B returned no parsed output')
        return response.parsed_output
      }),
  }
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export function configuredProvider(): ProviderName | null {
  const explicit = process.env.CLASSIFIER_PROVIDER?.trim().toLowerCase()
  if (explicit && isProviderName(explicit)) return explicit

  // Auto-detect from whichever key is present.
  for (const name of DETECTION_ORDER) {
    const keyEnv = PRESETS[name].keyEnv
    if (keyEnv && process.env[keyEnv]) return name
  }
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic'

  // Ollama needs no key, so it can only be chosen explicitly — otherwise a
  // machine that happens to run Ollama would silently hijack the pipeline.
  return null
}

export const NO_PROVIDER_MESSAGE = [
  'No classifier configured. Set one of these in .env, then restart:',
  ...Object.entries(PRESETS).map(
    ([name, preset]) =>
      `  ${(preset.keyEnv ?? `CLASSIFIER_PROVIDER="${name}"`).padEnd(22)} ${preset.label} — ${preset.cost}`,
  ),
  `  ${'ANTHROPIC_API_KEY'.padEnd(22)} Anthropic — about $1.20/month at 20 emails a day`,
].join('\n')

let cached: Classifier | null = null
let cachedFor: string | null = null

export function getClassifier(): Classifier {
  const provider = configuredProvider()
  if (!provider) throw new Error(NO_PROVIDER_MESSAGE)

  // Key on provider AND model so a changed env var rebuilds the client.
  const key = `${provider}:${process.env.CLASSIFIER_MODEL ?? ''}:${process.env.HF_MODEL ?? ''}`
  if (cached && cachedFor === key) return cached

  cached = provider === 'anthropic' ? anthropicClassifier() : openAICompatibleClassifier(provider)
  cachedFor = key
  return cached
}

/** Test seam: drop the memoised client. */
export function resetClassifier(): void {
  cached = null
  cachedFor = null
}
