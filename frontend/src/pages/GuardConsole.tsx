import { type FormEvent, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { ChevronRight, Download, SlidersHorizontal } from 'lucide-react'
import CopyButton from '../components/CopyButton'
import GuardExplanation from '../components/GuardExplanation'
import ExplainButton from '../components/ExplainButton'
import {
  BatchCheck,
  ExportLogDialog,
  GuardSettingsDialog,
  LayerResult,
} from '../components/GuardTools'
import {
  GUARD_LAYERS,
  asSentence,
  decisionMeta,
  layerSummary,
  type GuardLayer,
} from '../utils/guard'
import {
  Badge,
  Empty,
  ErrorState,
  Metric,
  PageHeader,
  SkeletonRows,
  Spinner,
} from '../components/ui'
import { formatRelativeTime, parseServerDate } from '../utils/date'
import { TONE_TEXT } from '../utils/risk'
import { apiErrorMessage } from '../utils/apiError'
import {
  guardApi,
  guardHistoryApi,
  type GuardExplainResponse,
  type GuardScanLog,
  type GuardScanResponse,
  type GuardTestResponse,
} from '../services/api'

type GuardMetrics = {
  decision: string
  confidence: number
  matchedPatternCount: number
  matchedPatterns: string[]
  hasSanitizedPrompt: boolean
  scannedAt: string
}

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function buildMetrics(result: GuardScanResponse | null, scannedAt: string): GuardMetrics | null {
  if (!result) {
    return null
  }

  const matchedPatterns = result.matched_patterns ?? []

  return {
    decision: result.decision,
    confidence: result.confidence,
    matchedPatternCount: matchedPatterns.length,
    matchedPatterns,
    hasSanitizedPrompt: Boolean(result.sanitized_prompt),
    scannedAt,
  }
}

const PROMPT_BLOCK =
  'whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 px-3.5 py-3 font-mono text-[0.8125rem] leading-6 text-ink'

/* ------------------------------------------------------- Recent scans */

// Plain words for the regex categories in matched_patterns. Each entry reads
// "category: matched phrase", e.g. "instruction_override: Ignore all previous
// instructions". Other categories fall back to their own name.
const PATTERN_REASONS: Partial<Record<string, string>> = {
  instruction_override: 'Tried to override its instructions',
  role_hijacking: 'Tried to give it a new role',
  prompt_disclosure: 'Asked about its system prompt',
}

function patternReason(entry: string): string {
  const separator = entry.indexOf(':')
  const category = (separator === -1 ? entry : entry.slice(0, separator)).trim()
  return PATTERN_REASONS[category] ?? `Matched the ${category.replace(/_/g, ' ')} pattern`
}

/** "A", "A and b", "A, b and c" */
function joinPhrases(phrases: string[]): string {
  const [first, ...rest] = phrases
  if (rest.length === 0) return first
  const tail = rest.map((p) => p.charAt(0).toLowerCase() + p.slice(1))
  return `${[first, ...tail.slice(0, -1)].join(', ')} and ${tail[tail.length - 1]}`
}

function scanReason(log: GuardScanLog): string {
  const reasons = Array.from(
    new Set(
      (log.matched_patterns ?? [])
        .filter((entry): entry is string => typeof entry === 'string')
        .map(patternReason),
    ),
  )
  if (reasons.length > 0) return joinPhrases(reasons)
  // Without a regex match, only the classifier can sanitize or block.
  return log.decision === 'allow' ? 'No patterns matched' : 'Flagged by the classifier'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** HH:mm for today, "5 Dec" for earlier days, "5 Dec 2025" for earlier years. */
function formatScanTime(date: Date, now: Date): string {
  if (date.toDateString() === now.toDateString()) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`
}

function ScanRow({ log, now }: { log: GuardScanLog; now: Date }) {
  const decision = decisionMeta(log.decision)
  const scannedAt = parseServerDate(log.created_at)
  const valid = !Number.isNaN(scannedAt.getTime())

  return (
    <li className="rule-row">
      <time
        dateTime={valid ? scannedAt.toISOString() : undefined}
        title={valid ? scannedAt.toLocaleString() : undefined}
        className="w-14 flex-none text-sm tabular-nums text-muted"
      >
        {valid ? formatScanTime(scannedAt, now) : ''}
      </time>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-ink">{scanReason(log)}</p>
        <p className="meta font-mono" title={log.prompt_hash}>
          <span className="sr-only">Fingerprint </span>
          {log.prompt_hash.slice(0, 8)}
        </p>
      </div>
      <Badge tone={decision.tone}>{decision.label}</Badge>
    </li>
  )
}

function RecentScans() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['guard-history'],
    queryFn: () => guardHistoryApi.list({ limit: 8 }),
  })
  const now = new Date()

  return (
    <section aria-labelledby="guard-history-title" className="mt-2 2xl:mt-0">
      <h2 id="guard-history-title" className="section-title">
        Recent scans
      </h2>
      <p className="meta mb-3 mt-0.5">
        Prompts are logged as a SHA-256 hash, not the full text. When a pattern matches, the
        matched phrase is kept too.
      </p>
      {isPending ? (
        <div>
          <p role="status" className="sr-only">
            Loading recent scans
          </p>
          <SkeletonRows rows={4} />
        </div>
      ) : isError || !data ? (
        <ErrorState
          title="Unable to load recent scans"
          message={error instanceof Error ? error.message : 'Please try again.'}
          onRetry={() => refetch()}
        />
      ) : data.items.length === 0 ? (
        <Empty title="No scans yet" />
      ) : (
        <ul>
          {data.items.map((log) => (
            <ScanRow key={log.id} log={log} now={now} />
          ))}
        </ul>
      )}
    </section>
  )
}

/* ----------------------------------------------------- Weekly figures */

function WeeklyFigures() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['guard-stats', '7d'],
    queryFn: () => guardApi.stats('7d'),
  })

  if (isPending) {
    return (
      <div>
        <p role="status" className="sr-only">
          Loading figures for the last 7 days
        </p>
        <div aria-hidden="true" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1 2xl:grid-cols-2 2xl:[&>*:first-child]:col-span-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-lg border border-line bg-surface px-4 py-3">
              <div className="skeleton h-3 w-24" />
              <div className="skeleton mt-2 h-6 w-12" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (isError || !data) {
    return (
      <ErrorState
        title="Unable to load figures for the last 7 days"
        message={error instanceof Error ? error.message : 'Please try again.'}
        onRetry={() => refetch()}
      />
    )
  }

  const total = data.total_scans
  if (total === 0) {
    return (
      <p className="meta">
        No prompts scanned in the last 7 days. Test one below, or send prompts to the guard API.
      </p>
    )
  }

  const blocked = data.by_decision.block?.count ?? 0
  const sanitized = data.by_decision.sanitize?.count ?? 0

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1 2xl:grid-cols-2 2xl:[&>*:first-child]:col-span-2">
      <Metric label="Scanned in the last 7 days" value={total.toLocaleString()} />
      <Metric
        label="Blocked"
        value={blocked.toLocaleString()}
        note={`${blocked.toLocaleString()} of ${total.toLocaleString()}`}
      />
      <Metric
        label="Sanitized"
        value={sanitized.toLocaleString()}
        note={`${sanitized.toLocaleString()} of ${total.toLocaleString()}`}
      />
    </div>
  )
}

export default function GuardConsole() {
  const queryClient = useQueryClient()
  const [prompt, setPrompt] = useState('')
  const [promptError, setPromptError] = useState<string | null>(null)
  const [submittedPrompt, setSubmittedPrompt] = useState('')
  const [result, setResult] = useState<GuardScanResponse | null>(null)
  const [explanation, setExplanation] = useState<GuardExplainResponse | null>(null)
  const [explanationError, setExplanationError] = useState<string | null>(null)
  const [isExplaining, setIsExplaining] = useState(false)
  const [scannedAt, setScannedAt] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'one' | 'many'>('one')
  const [layer, setLayer] = useState<GuardLayer>('all')
  const [layerResult, setLayerResult] = useState<GuardTestResponse | null>(null)
  const [dialog, setDialog] = useState<'settings' | 'export' | null>(null)

  const metrics = useMemo(
    () => buildMetrics(result, scannedAt),
    [result, scannedAt]
  )

  const responsePayload = useMemo(
    () => result ? formatJson(result) : '',
    [result]
  )

  const rawMetrics = useMemo(
    () => metrics ? formatJson(metrics) : '',
    [metrics]
  )

  const handleScan = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const trimmedPrompt = prompt.trim()

    if (!trimmedPrompt) {
      setPromptError('Enter a prompt to check.')
      setError(null)
      setSubmittedPrompt('')
      setResult(null)
      setLayerResult(null)
      setExplanation(null)
      setExplanationError(null)
      setScannedAt('')
      return
    }

    setPromptError(null)
    setSubmittedPrompt(trimmedPrompt)
    setIsLoading(true)
    setError(null)
    setResult(null)
    setLayerResult(null)
    setExplanation(null)
    setExplanationError(null)
    setScannedAt('')

    if (layer !== 'all') {
      try {
        setLayerResult(await guardApi.testLayer(trimmedPrompt, layer))
      } catch (testError: unknown) {
        setError(apiErrorMessage(testError, 'Unable to run this check right now.'))
      } finally {
        setIsLoading(false)
      }
      return
    }

    try {
      const data = await guardApi.scan(trimmedPrompt)

      if (!data || typeof data !== 'object' || !data.decision) {
        setError('The server returned an empty or invalid response. Please try again.')
        return
      }

      setResult(data)
      setScannedAt(new Date().toISOString())
      // The scan is logged before the response returns, so refresh both lists.
      queryClient.invalidateQueries({ queryKey: ['guard-stats'] })
      queryClient.invalidateQueries({ queryKey: ['guard-history'] })
    } catch (scanError: unknown) {
      setError(apiErrorMessage(scanError, 'Unable to run the guard scan right now.'))
    } finally {
      setIsLoading(false)
    }
  }

  const handleExplain = async () => {
    if (!submittedPrompt) return
    setIsExplaining(true)
    setExplanationError(null)
    try {
      const data = await guardApi.explain(submittedPrompt)
      setExplanation(data)
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Unable to generate explanation right now.'
      setExplanationError(message)
    } finally {
      setIsExplaining(false)
    }
  }

  const verdict = !isLoading && result ? decisionMeta(result.decision) : null
  const layerVerdict = !isLoading && layerResult ? layerSummary(layerResult) : null

  return (
    <div>
      <PageHeader
        title="Prompt guard"
        subtitle="Checks prompts for injection attempts, then passes, sanitizes or blocks each one."
        actions={
          <>
            <button type="button" onClick={() => setDialog('export')} className="btn-secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Download log
            </button>
            <button type="button" onClick={() => setDialog('settings')} className="btn-secondary">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Settings
            </button>
          </>
        }
      />
      {dialog === 'settings' && <GuardSettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'export' && <ExportLogDialog onClose={() => setDialog(null)} />}

      {/* One column: figures, form, recent scans. From 2xl the form and its
          result get the left column, and the figures and recent scans sit
          on the right. */}
      <div className="grid gap-y-8 [grid-template-areas:'figures'_'main'_'recent'] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] 2xl:grid-rows-[auto_1fr] 2xl:gap-x-12 2xl:[grid-template-areas:'main_figures'_'main_recent']">
        <section aria-label="Last 7 days" className="min-w-0 max-w-3xl [grid-area:figures]">
          <WeeklyFigures />
        </section>

        <div className="min-w-0 max-w-3xl [grid-area:main] 2xl:max-w-none">
          <div role="group" aria-label="What to check" className="mb-5 flex gap-1.5">
            <button
              type="button"
              aria-pressed={mode === 'one'}
              onClick={() => setMode('one')}
              className="chip"
            >
              One prompt
            </button>
            <button
              type="button"
              aria-pressed={mode === 'many'}
              onClick={() => setMode('many')}
              className="chip"
            >
              Several prompts
            </button>
          </div>

          {mode === 'many' ? (
            <BatchCheck />
          ) : (
            <>
              <form onSubmit={handleScan}>
                <label htmlFor="guard-prompt" className="label">
                  Test a prompt
                </label>
                <textarea
                  id="guard-prompt"
                  value={prompt}
                  onChange={(event) => {
                    setPrompt(event.target.value)
                    if (promptError) setPromptError(null)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                  placeholder="Paste the prompt you want to check"
                  rows={6}
                  disabled={isLoading}
                  aria-invalid={promptError ? true : undefined}
                  aria-describedby={promptError ? 'guard-prompt-error' : undefined}
                  className={clsx('field resize-y leading-6', promptError && 'field-invalid')}
                />
                {promptError && (
                  <p id="guard-prompt-error" role="alert" className="field-error">
                    {promptError}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <label htmlFor="guard-layer" className="text-sm text-muted">
                    Check with
                  </label>
                  <select
                    id="guard-layer"
                    value={layer}
                    onChange={(event) => {
                      setLayer(event.target.value as GuardLayer)
                      setResult(null)
                      setLayerResult(null)
                      setError(null)
                    }}
                    disabled={isLoading}
                    className="field w-auto py-1.5"
                  >
                    {GUARD_LAYERS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {layer !== 'all' && (
                    <span className="meta">One layer's raw output. Not logged.</span>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <button type="submit" disabled={isLoading} className="btn-primary">
                    Check prompt
                  </button>
                  {isLoading && <Spinner label="Checking prompt" />}
                  <p aria-live="polite" className="min-w-0 flex-1 text-sm">
                    {verdict && result && (
                      <span className={verdict.tone === 'neutral' ? 'text-ink' : TONE_TEXT[verdict.tone]}>
                        <span className="font-semibold">{verdict.label}.</span> {asSentence(result.reasoning)}
                      </span>
                    )}
                    {layerVerdict && (
                      <span className={layerVerdict.tone === 'neutral' ? 'text-ink' : TONE_TEXT[layerVerdict.tone]}>
                        {layerVerdict.text}
                      </span>
                    )}
                  </p>
                </div>
              </form>

              {!isLoading && error && (
                <div className="mt-5">
                  <ErrorState title="Couldn't check this prompt" message={error} />
                </div>
              )}

              {!isLoading && layerResult && <LayerResult response={layerResult} />}

              {!isLoading && result && metrics && (
                <section aria-labelledby="guard-result-title" className="mt-8 border-t border-line pt-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="guard-result-title" className="section-title">
                      Result
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <ExplainButton busy={isExplaining} onClick={handleExplain} />
                      <CopyButton
                        text={responsePayload}
                        label="Copy response"
                        successMessage="Response JSON copied"
                      />
                      <CopyButton
                        text={rawMetrics}
                        label="Copy metrics"
                        successMessage="Metrics JSON copied"
                      />
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
                    <Metric label="Confidence" value={`${(metrics.confidence * 100).toFixed(1)}%`} />
                    <Metric label="Matched patterns" value={metrics.matchedPatternCount} />
                    <Metric label="Checked" value={formatRelativeTime(new Date(scannedAt))} />
                  </div>

                  {(explanation || explanationError) && (
                    <div className="mt-6">
                      {explanationError ? (
                        <ErrorState title="Couldn't generate an explanation" message={explanationError} />
                      ) : (
                        explanation && (
                          <GuardExplanation
                            text={submittedPrompt}
                            explanation={explanation}
                          />
                        )
                      )}
                    </div>
                  )}

                  <div className="mt-6">
                    <h3 className="font-medium text-ink">Matched patterns</h3>
                    {metrics.matchedPatterns.length > 0 ? (
                      <ul className="mt-2">
                        {metrics.matchedPatterns.map((pattern, index) => (
                          <li key={`${pattern}-${index}`} className="rule-row py-2.5">
                            <span className="min-w-0 break-words font-mono text-[0.8125rem]">{pattern}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="meta mt-1">No regex patterns matched.</p>
                    )}
                  </div>

                  {result.sanitized_prompt && (
                    <div className="mt-6">
                      <h3 className="mb-2 font-medium text-ink">Sanitized prompt</h3>
                      <pre className={PROMPT_BLOCK}>{result.sanitized_prompt}</pre>
                    </div>
                  )}

                  <div className="mt-6">
                    <h3 className="mb-2 font-medium text-ink">Submitted prompt</h3>
                    <pre className={clsx(PROMPT_BLOCK, 'max-h-56 overflow-auto')}>{submittedPrompt}</pre>
                  </div>

                  <details className="group mt-6 rounded-lg border border-line bg-surface-2">
                    <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
                      <ChevronRight
                        className="h-4 w-4 flex-none text-muted transition-transform group-open:rotate-90"
                        aria-hidden="true"
                      />
                      Raw JSON
                    </summary>
                    <div className="space-y-4 border-t border-line px-4 py-4">
                      <div>
                        <p className="meta mb-1.5">Response payload</p>
                        <pre className="max-h-80 overflow-auto font-mono text-xs leading-6 text-ink">
                          {responsePayload}
                        </pre>
                      </div>
                      <div>
                        <p className="meta mb-1.5">Metrics</p>
                        <pre className="max-h-80 overflow-auto font-mono text-xs leading-6 text-ink">
                          {rawMetrics}
                        </pre>
                      </div>
                    </div>
                  </details>
                </section>
              )}
            </>
          )}
        </div>

        <div className="min-w-0 max-w-3xl [grid-area:recent]">
          <RecentScans />
        </div>
      </div>
    </div>
  )
}
