import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'
import { Empty, ErrorState, RiskBadge, SkeletonRows, Spinner } from './ui'
import { classificationApi, type RiskExplanation } from '../services/api'
import { apiErrorMessage } from '../utils/apiError'
import { formatRelativeTime, parseServerDate } from '../utils/date'
import { riskMeta } from '../utils/risk'

/**
 * Extra tools under the questionnaire: a quick read from a description, the
 * signed-in user's past assessments, and what each question looks for.
 * Each section loads its data the first time it is opened.
 */
export default function ClassificationExtras() {
  return (
    <div className="mt-12 border-b border-line">
      <Disclosure
        title="Describe a system instead"
        hint="A quick read from a few sentences, without saving anything."
      >
        <QuickCheck />
      </Disclosure>
      <Disclosure title="Past assessments" hint="Every assessment saved to one of your AI systems.">
        <PastAssessments />
      </Disclosure>
      <Disclosure title="What the questions look for" hint="Each risk factor and the article behind it.">
        <RiskFactors />
      </Disclosure>
    </div>
  )
}

function Disclosure({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="group border-t border-line" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="section-title block">{title}</span>
          <span className="meta block">{hint}</span>
        </span>
        <ChevronDown
          className="h-4 w-4 flex-none text-muted transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="pb-6 pt-1">{open && children}</div>
    </details>
  )
}

/* ---------------------------------------------------------- Quick check */

const MIN_DESCRIPTION = 10
const MAX_DESCRIPTION = 5000

function QuickCheck() {
  const fieldId = useId()
  const [description, setDescription] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)

  const check = useMutation({ mutationFn: classificationApi.explain })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const text = description.trim()
    if (text.length < MIN_DESCRIPTION) {
      setInputError('Write at least a sentence about what the system does.')
      return
    }
    setInputError(null)
    check.mutate(text)
  }

  return (
    <div>
      <form onSubmit={submit}>
        <label htmlFor={fieldId} className="label">
          What does the system do, and who does it affect?
        </label>
        <textarea
          id={fieldId}
          value={description}
          onChange={(e) => {
            setDescription(e.target.value)
            if (inputError) setInputError(null)
          }}
          rows={5}
          maxLength={MAX_DESCRIPTION}
          placeholder="For example: ranks job applicants' CVs and shortlists who gets an interview."
          aria-invalid={inputError ? true : undefined}
          aria-describedby={inputError ? `${fieldId}-error` : undefined}
          className={clsx('field resize-y leading-6', inputError && 'field-invalid')}
        />
        {inputError && (
          <p id={`${fieldId}-error`} role="alert" className="field-error">
            {inputError}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="submit" disabled={check.isPending} className="btn-secondary">
            Check description
          </button>
          {check.isPending && <Spinner label="Reading the description" />}
        </div>
      </form>

      {check.isError && (
        <div className="mt-5">
          <ErrorState
            title="Couldn't check this description"
            message={apiErrorMessage(check.error, 'Try again.')}
          />
        </div>
      )}
      {check.data && <QuickCheckResult result={check.data} />}
    </div>
  )
}

function QuickCheckResult({ result }: { result: RiskExplanation }) {
  const meta = riskMeta(result.risk_level)
  return (
    <section aria-live="polite" aria-label="Quick check result" className="sheet mt-5 p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <RiskBadge level={result.risk_level} />
        <span className="meta">{Math.round(result.confidence * 100)}% confidence</span>
      </div>
      {meta && <p className="mt-2 text-ink">{meta.when}</p>}

      {result.triggered_factors.length > 0 && (
        <div className="mt-5">
          <h3 className="font-medium text-ink">What points to this</h3>
          <ul className="mt-1">
            {result.triggered_factors.map((factor) => (
              <li key={factor.factor_id} className="rule-row items-start">
                <span className="min-w-0 flex-1">
                  {factor.question}
                  {factor.triggered_by.length > 0 && (
                    <span className="meta block">Matched: {factor.triggered_by.join(', ')}</span>
                  )}
                </span>
                <span className="meta flex-none whitespace-nowrap pt-0.5">{factor.article}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.relevant_articles.length > 0 && (
        <div className="mt-5">
          <h3 className="font-medium text-ink">Articles to read</h3>
          <ul className="mt-1">
            {result.relevant_articles.map((article) => (
              <li key={article.article} className="rule-row items-start">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{article.article}</span>
                  {article.title && <span className="text-muted"> · {article.title}</span>}
                  {article.summary && <span className="meta block">{article.summary}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.recommendations.length > 0 && (
        <div className="mt-5">
          <h3 className="font-medium text-ink">Next steps</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 marker:text-muted">
            {result.recommendations.map((item, index) => (
              <li key={`${index}-${item}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="meta mt-5">
        {result.disclaimer ?? 'A keyword reading, not legal advice.'} The questions above give a fuller
        result.
      </p>
    </section>
  )
}

/* ---------------------------------------------------- Past assessments */

const HISTORY_PAGE_SIZE = 10

function PastAssessments() {
  const [page, setPage] = useState(1)
  const { data, isPending, isError, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['classification-history', page],
    queryFn: () => classificationApi.history(page, HISTORY_PAGE_SIZE),
    placeholderData: (previous) => previous,
  })

  if (isPending) {
    return (
      <div>
        <p role="status" className="sr-only">
          Loading past assessments
        </p>
        <SkeletonRows rows={3} />
      </div>
    )
  }
  if (isError || !data) {
    return (
      <ErrorState
        title="Couldn't load past assessments"
        message={apiErrorMessage(error, 'Try again.')}
        onRetry={() => refetch()}
      />
    )
  }
  if (data.total === 0) {
    return <Empty title="No assessments yet" message="Assess one of your AI systems to see it here." />
  }

  const pages = Math.max(1, Math.ceil(data.total / HISTORY_PAGE_SIZE))

  return (
    <div className={clsx(isPlaceholderData && 'opacity-60')}>
      <ul>
        {data.items.map((item, index) => {
          const at = parseServerDate(item.timestamp)
          const valid = !Number.isNaN(at.getTime())
          return (
            <li key={`${item.system_id}-${item.timestamp}-${index}`} className="rule-row">
              <span className="min-w-0 flex-1">
                <Link to={`/ai-systems/${item.system_id}`} className="link truncate">
                  {item.system_name}
                </Link>
                {valid && (
                  <time dateTime={at.toISOString()} title={at.toLocaleString()} className="meta block">
                    {formatRelativeTime(at)}
                  </time>
                )}
              </span>
              <RiskBadge level={item.risk_level} />
            </li>
          )
        })}
      </ul>
      {pages > 1 && (
        <nav aria-label="Past assessments pages" className="mt-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="btn-secondary btn-sm"
          >
            Newer
          </button>
          <span className="meta">
            Page {page} of {pages}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(pages, p + 1))}
            disabled={page >= pages}
            className="btn-secondary btn-sm"
          >
            Older
          </button>
        </nav>
      )}
    </div>
  )
}

/* -------------------------------------------------------- Risk factors */

function RiskFactors() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['risk-factors'],
    queryFn: classificationApi.riskFactors,
    staleTime: Infinity,
  })

  if (isPending) {
    return (
      <div>
        <p role="status" className="sr-only">
          Loading risk factors
        </p>
        <SkeletonRows rows={4} />
      </div>
    )
  }
  if (isError || !data) {
    return (
      <ErrorState
        title="Couldn't load the risk factors"
        message={apiErrorMessage(error, 'Try again.')}
        onRetry={() => refetch()}
      />
    )
  }

  return (
    <ul>
      {data.map((factor) => (
        <li key={factor.id} className="rule-row items-start">
          <span className="min-w-0 flex-1">
            {factor.question}
            <span className="meta block">{factor.article}</span>
          </span>
          <RiskBadge level={factor.triggers_level} className="flex-none" />
        </li>
      ))}
    </ul>
  )
}
