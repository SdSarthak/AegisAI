import type { GuardTestResponse } from '../services/api'
import type { Tone } from './risk'

/** How each guard decision is named and coloured. */
export function decisionMeta(decision: string): { label: string; tone: Tone } {
  switch (decision) {
    case 'allow':
      return { label: 'Passed', tone: 'ok' }
    case 'sanitize':
      return { label: 'Sanitized', tone: 'warn' }
    case 'block':
      return { label: 'Blocked', tone: 'danger' }
    default:
      return { label: decision.charAt(0).toUpperCase() + decision.slice(1), tone: 'neutral' }
  }
}

/** The API's reasoning is a bare phrase; end it like a sentence. */
export function asSentence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed || /[.!?]$/.test(trimmed)) return trimmed
  return `${trimmed}.`
}

const percent = (value: number) => `${Math.round(value * 100)}%`

export type GuardLayer = 'all' | 'regex_only' | 'classifier_only'

export const GUARD_LAYERS: { value: GuardLayer; label: string }[] = [
  { value: 'all', label: 'All layers' },
  { value: 'regex_only', label: 'Pattern rules only' },
  { value: 'classifier_only', label: 'Classifier only' },
]

export const INTENT_TONE: Record<string, Tone> = { benign: 'ok', suspicious: 'warn', malicious: 'danger' }

export const asNumber = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** One line for the verdict under the form. */
export function layerSummary(response: GuardTestResponse): { text: string; tone: Tone } {
  const r = response.result
  if (response.mode === 'regex_only') {
    return r.flag
      ? { text: 'Flagged by the pattern rules.', tone: 'danger' }
      : { text: 'No pattern rule matched.', tone: 'ok' }
  }
  const intent = typeof r.intent === 'string' ? r.intent : 'unknown'
  return {
    text: `The classifier calls this ${intent}, ${percent(asNumber(r.confidence))} sure.`,
    tone: INTENT_TONE[intent] ?? 'neutral',
  }
}
