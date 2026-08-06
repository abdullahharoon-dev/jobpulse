import { getClassifier } from '@/lib/classify/providers'

export {
  EMAIL_CATEGORIES,
  extractionSchema,
  relevanceSchema,
  type ExtractionResult,
  type RelevanceResult,
} from '@/lib/classify/prompts'
export {
  NO_PROVIDER_MESSAGE,
  PRESETS,
  configuredProvider,
  getClassifier,
  resetClassifier,
  type Classifier,
  type OpenAICompatibleProvider,
  type ProviderName,
} from '@/lib/classify/providers'

/**
 * Two-stage email classification.
 *
 * Stage A is a cheap relevance check on subject + snippet. Stage B extracts
 * structured detail from the full body, and runs only on what Stage A keeps.
 *
 * The provider (Anthropic or a model on Hugging Face) is chosen from the
 * environment. Everything below is provider-independent.
 */

export type ClassificationOutcome =
  | { kind: 'IRRELEVANT'; stage: 'A' }
  | { kind: 'CLASSIFIED'; stage: 'B'; result: import('@/lib/classify/prompts').ExtractionResult }
  /** Both stages ran but produced nothing usable — route to the review queue. */
  | { kind: 'FAILED'; stage: 'A' | 'B'; error: string }

/**
 * Run Stage A, then Stage B only if warranted.
 *
 * `loadBody` is a callback rather than a value so the body is fetched only once
 * Stage A has said the email is worth reading. That saves a Gmail API call per
 * irrelevant message, and means bodies are pulled for the smallest possible set
 * of emails — which is the practical form of the privacy promise.
 */
export async function classify(
  input: { from: string; subject: string; snippet: string },
  loadBody: () => Promise<string>,
): Promise<ClassificationOutcome> {
  let classifier
  try {
    classifier = getClassifier()
  } catch (error) {
    return {
      kind: 'FAILED',
      stage: 'A',
      error: error instanceof Error ? error.message : String(error),
    }
  }

  try {
    const relevance = await classifier.classifyRelevance(input)
    if (!relevance.relevant) return { kind: 'IRRELEVANT', stage: 'A' }
  } catch (error) {
    return {
      kind: 'FAILED',
      stage: 'A',
      error: error instanceof Error ? error.message : String(error),
    }
  }

  try {
    const body = await loadBody()
    const result = await classifier.classifyEmail({
      from: input.from,
      subject: input.subject,
      body,
    })
    return { kind: 'CLASSIFIED', stage: 'B', result }
  } catch (error) {
    return {
      kind: 'FAILED',
      stage: 'B',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
