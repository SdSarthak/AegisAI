/**
 * GuardExplanation: highlighted token viewer for Guard SHAP/LIME results.
 *
 * Renders the original text with each token tinted by the sign and size of
 * its attribution. Attributions are relative to the classifier's predicted
 * label, so the tint follows the direction of risk: danger for tokens that
 * push toward a flagged label (suspicious, malicious) or away from benign,
 * ok for the other direction. A stronger tint means more influence.
 *
 * Each token's tooltip shows its numeric attribution; the header shows the
 * predicted label, its probability, the method and how long it took.
 */

import { useMemo } from 'react'
import clsx from 'clsx'

import type { GuardExplainResponse, GuardTokenAttribution } from '../services/api'
import { TONE_TEXT, type Tone } from '../utils/risk'
import { Badge } from './ui'

interface Props {
  text: string
  explanation: GuardExplainResponse
}

type RenderSegment =
  | { kind: 'gap'; start: number; end: number; text: string }
  | { kind: 'token'; start: number; end: number; text: string; token: GuardTokenAttribution }

// Build a flat list of segments covering the entire input text. Anywhere
// a token's char_span sits, we emit a `token` segment; gaps between
// consecutive tokens (whitespace, punctuation tokens dropped by the
// tokenizer) become plain `gap` text.
function buildSegments(
  text: string,
  tokens: GuardTokenAttribution[],
): RenderSegment[] {
  // Tokens may come back unsorted (LIME doesn't guarantee order); sort by
  // start offset, dropping any overlapping ones to keep render stable.
  const sorted = [...tokens]
    .filter((t) => t.char_span[1] > t.char_span[0])
    .sort((a, b) => a.char_span[0] - b.char_span[0])

  const segments: RenderSegment[] = []
  let cursor = 0
  for (const tok of sorted) {
    const [start, end] = tok.char_span
    if (start < cursor || end > text.length) continue // overlap / oob — skip
    if (start > cursor) {
      segments.push({
        kind: 'gap',
        start: cursor,
        end: start,
        text: text.slice(cursor, start),
      })
    }
    segments.push({
      kind: 'token',
      start,
      end,
      text: text.slice(start, end),
      token: tok,
    })
    cursor = end
  }
  if (cursor < text.length) {
    segments.push({
      kind: 'gap',
      start: cursor,
      end: text.length,
      text: text.slice(cursor),
    })
  }
  return segments
}

// Five intensity buckets, weakest first. Written out in full because
// Tailwind can't see class names built at runtime.
const DANGER_TINTS = ['bg-danger/15', 'bg-danger/20', 'bg-danger/25', 'bg-danger/30', 'bg-danger/40']
const OK_TINTS = ['bg-ok/15', 'bg-ok/20', 'bg-ok/25', 'bg-ok/30', 'bg-ok/40']

function labelTone(label: string): Tone {
  const l = label.toLowerCase()
  if (l === 'malicious') return 'danger'
  if (l === 'suspicious') return 'warn'
  return 'ok'
}

// A positive attribution pushes toward the predicted label, a negative one
// away from it. Translate that into risk: danger when the token makes an
// injection more likely, ok when it makes one less likely.
function directionTone(attribution: number, labelIsFlagged: boolean): Tone {
  if (attribution === 0) return 'neutral'
  const towardLabel = attribution > 0
  return towardLabel === labelIsFlagged ? 'danger' : 'ok'
}

function tokenClass(attribution: number, maxAbs: number, labelIsFlagged: boolean): string {
  if (maxAbs === 0) return 'bg-line/60'
  const tone = directionTone(attribution, labelIsFlagged)
  if (tone === 'neutral') return ''
  const intensity = Math.min(Math.abs(attribution) / maxAbs, 1)
  const bucket = Math.ceil(intensity * 5) // 1..5
  return (tone === 'danger' ? DANGER_TINTS : OK_TINTS)[bucket - 1]
}

function formatAttribution(attribution: number): string {
  return `${attribution >= 0 ? '+' : ''}${attribution.toFixed(3)}`
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export default function GuardExplanation({ text, explanation }: Props) {
  const maxAbs = useMemo(
    () =>
      explanation.tokens.reduce(
        (m, t) => Math.max(m, Math.abs(t.attribution)),
        0,
      ),
    [explanation.tokens],
  )

  const segments = useMemo(
    () => buildSegments(text, explanation.tokens),
    [text, explanation.tokens],
  )

  // Top 3 tokens by absolute attribution — surfaced as a list for screen
  // readers and quick auditor scanning.
  const topTokens = useMemo(
    () =>
      [...explanation.tokens]
        .sort((a, b) => Math.abs(b.attribution) - Math.abs(a.attribution))
        .slice(0, 3),
    [explanation.tokens],
  )

  const label = explanation.predicted_label
  const tone = labelTone(label)
  const labelIsFlagged = tone !== 'ok'
  const dangerLegend = labelIsFlagged ? `Pushes toward ${label}` : `Pushes away from ${label}`
  const okLegend = labelIsFlagged ? `Pushes away from ${label}` : `Pushes toward ${label}`

  return (
    <section className="space-y-5" aria-label="Guard explanation">
      <header>
        <h3 className="section-title">Which words mattered</h3>
        <p className="mt-1 text-sm">
          The classifier rates this prompt <Badge tone={tone}>{upperFirst(label)}</Badge> at{' '}
          <span className="tabular-nums">{(explanation.predicted_proba * 100).toFixed(1)}%</span>{' '}
          probability.
        </p>
        <p className="meta mt-0.5">
          <span className="font-mono uppercase">{explanation.method}</span>
          {` attribution, model v${explanation.model_version}, `}
          <span className="tabular-nums">{explanation.latency_ms.toFixed(0)} ms</span>
        </p>
      </header>

      <div>
        <p className="meta mb-1.5">Highlighted prompt</p>
        <div
          className="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface px-3.5 py-3 font-mono text-[0.8125rem] leading-7 text-ink"
          role="region"
          aria-label="Highlighted prompt tokens"
        >
          {segments.map((seg, i) =>
            seg.kind === 'gap' ? (
              <span key={i}>{seg.text}</span>
            ) : (
              <span
                key={i}
                className={clsx(
                  tokenClass(seg.token.attribution, maxAbs, labelIsFlagged),
                  'rounded-[3px] px-0.5 transition-colors',
                )}
                tabIndex={0}
                title={`${seg.token.token}: ${formatAttribution(seg.token.attribution)}`}
                aria-label={`Token ${seg.token.token}, attribution ${seg.token.attribution.toFixed(3)}`}
              >
                {seg.text}
              </span>
            ),
          )}
        </div>
        <ul className="meta mt-2 flex flex-wrap items-center gap-x-5 gap-y-1" aria-label="Highlight key">
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-sm bg-danger/40" />
            {dangerLegend}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-3 w-3 rounded-sm bg-ok/40" />
            {okLegend}
          </li>
          <li>Stronger highlight, more influence</li>
        </ul>
      </div>

      {topTokens.length > 0 && (
        <div>
          <p className="meta mb-1">Top contributing tokens</p>
          <ul>
            {topTokens.map((t, i) => (
              <li
                key={`${t.token}-${t.char_span[0]}-${i}`}
                className="flex items-center justify-between gap-3 border-t border-line py-2 text-sm"
              >
                <code className="min-w-0 break-all font-mono text-ink">{t.token}</code>
                <span
                  className={clsx(
                    'font-mono tabular-nums',
                    TONE_TEXT[directionTone(t.attribution, labelIsFlagged)],
                  )}
                >
                  {formatAttribution(t.attribution)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="text-[0.8125rem] text-muted">
        <summary className="cursor-pointer hover:text-ink">
          What do these numbers mean?
        </summary>
        <p className="mt-2 max-w-[70ch] leading-relaxed">
          Attributions are{' '}
          <a
            href="https://shap.readthedocs.io/en/latest/example_notebooks/text_examples/sentiment_analysis/Emotion%20classification%20multiclass%20example.html"
            target="_blank"
            rel="noopener noreferrer"
            className="link"
          >
            Shapley values
          </a>{' '}
          when the method is <span className="font-mono">shap</span>, or LIME's
          local linear coefficients otherwise. The size shows how much a token
          mattered and the sign shows its direction relative to the predicted
          label. Together they add up to about{' '}
          <span className="font-mono">
            {(explanation.predicted_proba - explanation.base_value).toFixed(3)}
          </span>
          , the gap between the base prediction (
          <span className="font-mono">
            {explanation.base_value.toFixed(3)}
          </span>
          ) and the probability for this prompt.
        </p>
      </details>
    </section>
  )
}
