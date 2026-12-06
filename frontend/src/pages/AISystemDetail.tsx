import { useEffect, useId, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { CheckCircle2, CircleDashed, CopyPlus, FileText, RefreshCw } from 'lucide-react'

import {
  aiSystemsApi,
  badgeUrl,
  classificationApi,
  documentsApi,
  type AISystemChange,
  type AISystemRecord,
  type ComplianceDocumentRecord,
  type ComplianceGapItem,
} from '../services/api'
import CopyButton from '../components/CopyButton'
import { ErrorState, PageHeader, ProgressBar, RiskBadge, SkeletonRows, Spinner } from '../components/ui'
import { apiErrorMessage } from '../utils/apiError'
import { parseServerDate } from '../utils/date'
import { docStatus, docType, humanize } from '../utils/documents'
import { recordRecentlyViewed } from '../utils/recentlyViewed'
import { riskMeta, STATUS, statusMeta } from '../utils/risk'
import { notify } from '../utils/toast'

const HISTORY_PAGE = 10

function ago(value: string): string {
  const date = parseServerDate(value)
  return Number.isNaN(date.getTime()) ? '' : formatDistanceToNow(date, { addSuffix: true })
}

/** A changed field's value in words: tiers and statuses get their labels. */
function describeValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty'
  if (key === 'risk_level') return riskMeta(String(value))?.label ?? String(value)
  if (key === 'compliance_status') return statusMeta(String(value)).label
  if (typeof value === 'number') return key === 'compliance_score' ? `${Math.round(value)}%` : String(value)
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const FIELD_LABELS: Record<string, string> = {
  risk_level: 'Risk tier',
  compliance_status: 'Status',
  compliance_score: 'Score',
  use_case: 'Use case',
  questionnaire_responses: 'Assessment answers',
}

function GapRow({ item }: { item: ComplianceGapItem }) {
  const Icon = item.status === 'done' ? CheckCircle2 : CircleDashed
  const label = item.status === 'done' ? 'Done' : item.status === 'partial' ? 'Partly done' : 'Missing'
  return (
    <li className="flex items-start gap-3 border-t border-line py-3">
      <Icon
        className={clsx(
          'mt-0.5 h-[1.125rem] w-[1.125rem] flex-none',
          item.status === 'done' ? 'text-ok' : item.status === 'partial' ? 'text-warn' : 'text-muted',
        )}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="text-ink">
          <span className="sr-only">{label}: </span>
          {item.requirement}
        </p>
        {item.status !== 'done' && item.action_needed && <p className="meta mt-0.5">{item.action_needed}</p>}
      </div>
      <span className="meta flex-none whitespace-nowrap pt-0.5">{item.article_reference}</span>
    </li>
  )
}

function Requirements({ system }: { system: AISystemRecord }) {
  const gaps = useQuery({ queryKey: ['ai-system-gaps', system.id, system.updated_at], queryFn: () => aiSystemsApi.gaps(system.id) })

  if (gaps.isLoading) return <SkeletonRows rows={4} />
  if (gaps.isError) {
    return (
      <ErrorState
        title="Couldn’t check the requirements"
        message={apiErrorMessage(gaps.error, 'Try again in a moment.')}
        onRetry={() => gaps.refetch()}
      />
    )
  }
  const data = gaps.data!
  const open = data.requirements.filter((item) => item.status !== 'done')
  const done = data.requirements.filter((item) => item.status === 'done')

  return (
    <>
      {!system.risk_level && (
        <p className="mb-3 text-sm text-muted">
          Not assessed yet, so these are the duties for minimal-risk systems.{' '}
          <Link to={`/classification/${system.id}`} className="link">
            Assess it
          </Link>{' '}
          for the full list.
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="meta">
          {data.done_count} of {data.total_requirements} done
          {data.partial_count > 0 && `, ${data.partial_count} partly`}
        </p>
        <p className="meta tabular-nums">
          {data.total_requirements ? Math.round((data.done_count / data.total_requirements) * 100) : 0}%
        </p>
      </div>
      <ProgressBar
        value={data.done_count}
        max={data.total_requirements}
        tone={data.missing_count === 0 ? 'ok' : 'brand'}
        label={`${data.done_count} of ${data.total_requirements} requirements done`}
        className="mt-1.5"
      />
      <ul className="mt-3 border-b border-line">
        {[...open, ...done].map((item) => (
          <GapRow key={`${item.article_reference}-${item.requirement}`} item={item} />
        ))}
      </ul>
    </>
  )
}

function SystemDocuments({ systemId }: { systemId: number }) {
  const documents = useQuery({
    queryKey: ['documents', 'for-system', systemId],
    // The list has no system filter, so read the newest hundred and pick this system's
    queryFn: () => documentsApi.list({ limit: 100 }) as Promise<ComplianceDocumentRecord[]>,
    select: (all) => all.filter((doc) => doc.ai_system_id === systemId),
  })

  if (documents.isLoading) return <SkeletonRows rows={2} />
  if (documents.isError) {
    return (
      <ErrorState
        title="Couldn’t load the documents"
        message={apiErrorMessage(documents.error, 'Try again in a moment.')}
        onRetry={() => documents.refetch()}
      />
    )
  }
  const items = documents.data ?? []
  if (items.length === 0) {
    return (
      <p className="border-t border-line py-4 text-sm text-muted">
        No documents for this system yet.{' '}
        <Link to="/documents" className="link">
          Generate one
        </Link>
        .
      </p>
    )
  }
  return (
    <ul className="border-b border-line">
      {items.map((doc) => (
        <li key={doc.id} className="rule-row py-2.5">
          <FileText className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
          <Link to={`/documents/${doc.id}`} className="min-w-0 flex-1 text-ink hover:underline">
            {docType(doc.document_type).label}
          </Link>
          <span className="meta whitespace-nowrap">{docStatus(doc.status).label}</span>
        </li>
      ))}
    </ul>
  )
}

function BadgeSnippet({ system }: { system: AISystemRecord }) {
  const fieldId = useId()
  // The badge route allows a few requests a minute for each system
  const [previewFailed, setPreviewFailed] = useState(false)
  const url = badgeUrl(system.id)
  const markdown = `[![AegisAI: ${system.name}](${url})](${window.location.origin})`
  return (
    <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start">
      {previewFailed ? (
        <p className="meta">The preview didn’t load. Reload the page in a minute to see it.</p>
      ) : (
        <img
          src={url}
          alt={`AegisAI badge for ${system.name}`}
          onError={() => setPreviewFailed(true)}
          className="h-5 max-w-full"
        />
      )}
      <div className="min-w-0">
        <label htmlFor={fieldId} className="label">
          Markdown
        </label>
        <div className="flex gap-2">
          <input
            id={fieldId}
            readOnly
            value={markdown}
            onFocus={(e) => e.currentTarget.select()}
            className="field min-w-0 font-mono text-xs"
          />
          <CopyButton text={markdown} label="Copy" successMessage="Badge copied" />
        </div>
        <p className="hint">
          Shows the risk tier and status, and updates by itself. It is public: anyone with the link sees this
          system’s name.
        </p>
      </div>
    </div>
  )
}

function History({ systemId }: { systemId: number }) {
  const [limit, setLimit] = useState(HISTORY_PAGE)
  const history = useQuery({
    queryKey: ['ai-system-history', systemId, limit],
    queryFn: () => aiSystemsApi.history(systemId, { limit }),
    placeholderData: (previous) => previous,
  })

  if (history.isLoading) return <SkeletonRows rows={2} />
  if (history.isError) {
    return (
      <ErrorState
        title="Couldn’t load the history"
        message={apiErrorMessage(history.error, 'Try again in a moment.')}
        onRetry={() => history.refetch()}
      />
    )
  }
  const items = history.data?.items ?? []
  if (items.length === 0) return <p className="border-t border-line py-4 text-sm text-muted">No changes yet.</p>

  return (
    <>
      <ol className="border-b border-line">
        {items.map((change: AISystemChange) => {
          const keys = Array.from(new Set([...Object.keys(change.new_values ?? {}), ...Object.keys(change.old_values ?? {})]))
          return (
            <li key={change.id} className="border-t border-line py-3">
              <p className="meta">{ago(change.changed_at)}</p>
              <ul className="mt-1 space-y-0.5">
                {keys.map((key) => (
                  <li key={key} className="text-sm text-ink [overflow-wrap:anywhere]">
                    <span className="font-medium">{FIELD_LABELS[key] ?? humanize(key)}</span>{' '}
                    <span className="text-muted">{describeValue(key, change.old_values?.[key])}</span>
                    {' → '}
                    {describeValue(key, change.new_values?.[key])}
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ol>
      {(history.data?.total ?? 0) > items.length && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + HISTORY_PAGE)}
          disabled={history.isFetching}
          className="btn-secondary btn-sm mt-3"
        >
          {history.isFetching ? 'Loading…' : 'Show older changes'}
        </button>
      )}
    </>
  )
}

export default function AISystemDetail() {
  const { id = '' } = useParams()
  const systemId = Number(id)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const statusId = useId()

  const system = useQuery({
    queryKey: ['ai-system', id],
    queryFn: () => aiSystemsApi.get(systemId) as Promise<AISystemRecord>,
    enabled: Number.isInteger(systemId) && systemId > 0,
    refetchOnMount: 'always',
  })

  useEffect(() => {
    if (system.data) recordRecentlyViewed(system.data)
  }, [system.data])

  const refresh = (updated?: AISystemRecord) => {
    if (updated) queryClient.setQueryData(['ai-system', id], updated)
    queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
    queryClient.invalidateQueries({ queryKey: ['ai-system-history', systemId] })
    queryClient.invalidateQueries({ queryKey: ['ai-system-gaps', systemId] })
  }

  const setStatus = useMutation({
    mutationFn: (status: string) => aiSystemsApi.setStatus(systemId, status),
    onSuccess: (updated) => {
      refresh(updated)
      notify.success(`Status set to ${statusMeta(updated.compliance_status).label}`)
    },
    onError: (error) => notify.error(apiErrorMessage(error, 'The status couldn’t be changed.')),
  })

  const duplicate = useMutation({
    mutationFn: () => aiSystemsApi.clone(systemId),
    onSuccess: (copy) => {
      queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
      notify.success(`Duplicated as ${copy.name}`)
      navigate(`/ai-systems/${copy.id}`)
    },
    onError: (error) => notify.error(apiErrorMessage(error, 'The system couldn’t be duplicated.')),
  })

  const rerun = useMutation({
    mutationFn: async () => {
      const result = await classificationApi.rerun([systemId])
      const item = result.results[0]
      // A new assessment can move the status too, so read the system again
      const updated = item && !item.error ? ((await aiSystemsApi.get(systemId)) as AISystemRecord) : undefined
      return { item, updated }
    },
    onSuccess: ({ item, updated }) => {
      if (!item || item.error) {
        notify.error(
          item?.error === 'Questionnaire responses missing'
            ? 'This system has no saved answers yet. Assess it first.'
            : item?.error ?? 'The assessment couldn’t be run again.',
        )
        return
      }
      const before = system.data
      const after = item.classification?.risk_level
      const label = riskMeta(after)?.label ?? after
      const risk = before?.risk_level === after ? `still ${label}` : `now ${label}`
      const statusMoved = updated && before && updated.compliance_status !== before.compliance_status
      notify.success(
        statusMoved
          ? `Checked again: ${risk}. Status moved to ${statusMeta(updated.compliance_status).label}.`
          : `Checked again: ${risk}`,
      )
      refresh(updated)
    },
    onError: (error) => notify.error(apiErrorMessage(error, 'The assessment couldn’t be run again.')),
  })

  if (system.isLoading) return <Spinner label="Loading the system" />
  if (system.isError || !system.data) {
    return (
      <div className="space-y-3">
        <ErrorState
          title="That AI system couldn’t be opened"
          message={apiErrorMessage(system.error, 'It may have been deleted.')}
          onRetry={() => system.refetch()}
        />
        <Link to="/ai-systems" className="link text-sm">
          Back to AI systems
        </Link>
      </div>
    )
  }

  const data = system.data
  const context = [data.use_case, data.sector, data.version && `Version ${data.version}`].filter(Boolean).join(' · ')
  const score = data.compliance_score == null ? null : Math.round(data.compliance_score)

  return (
    <div className="max-w-4xl">
      <PageHeader
        crumbs={[{ label: 'AI systems', to: '/ai-systems' }, { label: data.name }]}
        title={<span className="[overflow-wrap:anywhere]">{data.name}</span>}
        subtitle={data.description || context || undefined}
        actions={
          <>
            <button
              type="button"
              onClick={() => duplicate.mutate()}
              disabled={duplicate.isPending}
              className="btn-secondary"
            >
              <CopyPlus className="h-4 w-4" aria-hidden="true" />
              {duplicate.isPending ? 'Duplicating…' : 'Duplicate'}
            </button>
            {data.risk_level && (
              <button
                type="button"
                onClick={() => rerun.mutate()}
                disabled={rerun.isPending}
                className="btn-secondary"
                title="Run the saved answers through the classifier again"
              >
                <RefreshCw className={clsx('h-4 w-4', rerun.isPending && 'animate-spin')} aria-hidden="true" />
                Check again
              </button>
            )}
            <Link to={`/classification/${data.id}`} className="btn-primary">
              {data.risk_level ? 'Reassess' : 'Assess'}
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap items-end gap-x-8 gap-y-4 border-y border-line py-4">
        <div>
          <p className="meta mb-1">Risk tier</p>
          <RiskBadge level={data.risk_level} />
        </div>
        <div>
          <label htmlFor={statusId} className="meta mb-1 block">
            Status
          </label>
          <select
            id={statusId}
            value={data.compliance_status}
            onChange={(e) => setStatus.mutate(e.target.value)}
            disabled={setStatus.isPending}
            className="field w-auto py-1.5"
          >
            {Object.entries(STATUS).map(([value, meta]) => (
              <option key={value} value={value}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <p className="meta mb-1">Score</p>
          <p className="tabular-nums text-ink">{score === null ? 'Not scored yet' : `${score}%`}</p>
        </div>
        {data.description && context && (
          <div className="min-w-0">
            <p className="meta mb-1">Use</p>
            <p className="text-ink">{context}</p>
          </div>
        )}
        <p className="meta ml-auto">Updated {ago(data.updated_at)}</p>
      </div>

      <section aria-labelledby="system-requirements" className="mt-8">
        <h2 id="system-requirements" className="section-title mb-2">
          What the AI Act asks of it
        </h2>
        <Requirements system={data} />
      </section>

      <section aria-labelledby="system-documents" className="mt-10">
        <h2 id="system-documents" className="section-title mb-2">
          Documents
        </h2>
        <SystemDocuments systemId={data.id} />
      </section>

      <section aria-labelledby="system-badge" className="mt-10">
        <h2 id="system-badge" className="section-title">
          Compliance badge
        </h2>
        <p className="meta mb-4 mt-0.5">For a README, a product page or a trust page.</p>
        <BadgeSnippet system={data} />
      </section>

      <section aria-labelledby="system-history" className="mt-10">
        <h2 id="system-history" className="section-title mb-2">
          Change history
        </h2>
        <History systemId={data.id} />
      </section>
    </div>
  )
}
