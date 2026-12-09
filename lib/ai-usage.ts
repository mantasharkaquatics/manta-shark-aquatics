import { serviceClient } from '@/lib/api-auth'

/* What the AI costs the school, call by call (owner, 2026-12-09: "I want to
   know what I spend there every month, in the back office").

   Every call to Anthropic or OpenAI writes one ai_usage row
   (docs/migration-ai-usage.sql) with the tokens or seconds the provider
   reported and the dollars they come to at the prices below. Admin > AI 花費
   (/admin/ai-usage) adds them up by month and by feature.

   The dollars are an ESTIMATE from list prices; the provider's own bill is
   the truth (Anthropic: platform.claude.com > 支出與使用量; OpenAI: platform.
   openai.com > Usage). The cost is stored on the row, so a price change here
   does not rewrite past months. When a model or price changes, change PRICES.

   Recording never breaks the feature: any failure is a console.warn (not
   console.error, which mails the school -- lib/error-report.ts), and a
   missing table is silently skipped until the migration is run. */

export type AiFeature =
  | 'parent_chat'      // the family's AI assistant (app/api/chat/ai-reply)
  | 'guest_chat'       // the visitors' chat (app/api/chat/guest)
  | 'lesson_note'      // coach's spoken note -> written note
  | 'transcribe'       // coach's recording -> text (OpenAI)
  | 'note_translate'   // lesson note / assessment line translated
  | 'monthly_report'   // monthly report text
  | 'report_translate' // monthly report translated

/** US dollars per million tokens (Anthropic) or per minute (OpenAI audio).
 *  Anthropic: cache writes (5-minute) are 1.25x input, cache reads 0.1x. */
const PRICES: Record<string, { input?: number; output?: number; cacheWrite?: number; cacheRead?: number; perMinute?: number }> = {
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'gpt-transcribe': { perMinute: 0.0045 },
}
// A model not in the table is costed as Sonnet, so a new model shows up
// as roughly right rather than as $0.
const FALLBACK = PRICES['claude-sonnet-4-6']

type AnthropicUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
}

export function anthropicCost(model: string, u: AnthropicUsage | null | undefined): number {
  const p = PRICES[model] || FALLBACK
  if (!u) return 0
  return (
    (u.input_tokens || 0) * (p.input || 0) +
    (u.output_tokens || 0) * (p.output || 0) +
    (u.cache_creation_input_tokens || 0) * (p.cacheWrite || 0) +
    (u.cache_read_input_tokens || 0) * (p.cacheRead || 0)
  ) / 1_000_000
}

async function insert(row: Record<string, unknown>) {
  try {
    const { error } = await serviceClient().from('ai_usage').insert(row)
    if (error) {
      const code = (error as { code?: string }).code
      if (code === '42P01' || code === 'PGRST205') return // table not created yet
      console.warn('[ai-usage] could not record', error.message)
    }
  } catch (e) {
    console.warn('[ai-usage] could not record', e)
  }
}

/** One Anthropic Messages response. Pass the parsed JSON's `usage`. */
export async function recordAnthropic(feature: AiFeature, model: string, usage: AnthropicUsage | null | undefined) {
  if (!usage) return
  await insert({
    provider: 'anthropic',
    feature,
    model,
    input_tokens: usage.input_tokens || 0,
    output_tokens: usage.output_tokens || 0,
    cache_write_tokens: usage.cache_creation_input_tokens || 0,
    cache_read_tokens: usage.cache_read_input_tokens || 0,
    cost_usd: anthropicCost(model, usage),
  })
}

/** One OpenAI transcription. OpenAI bills it by the minute: the response's
 *  usage.seconds when it has one, else the length we measured (or 60s). */
export async function recordTranscription(model: string, usage: { seconds?: number } | null | undefined, fallbackSeconds?: number) {
  const seconds = Number(usage?.seconds) || fallbackSeconds || 60
  const p = PRICES[model]
  await insert({
    provider: 'openai',
    feature: 'transcribe',
    model,
    audio_seconds: Math.round(seconds),
    cost_usd: ((p?.perMinute ?? 0.006) * seconds) / 60,
  })
}
