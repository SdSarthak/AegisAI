import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isAxiosError } from 'axios'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, ChevronLeft, ChevronRight, Download, Pencil, Plus, Search, SearchX, Trash2, X } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { aiSystemsApi } from '../services/api'
import {
  ComplianceStatus,
  Empty,
  ErrorState,
  PageHeader,
  ProgressBar,
  RiskBadge,
  SkeletonRows,
  Spinner,
} from '../components/ui'
import { RISK, RISK_ORDER, STATUS, statusMeta } from '../utils/risk'
import { notify } from '../utils/toast'
import { parseServerDate } from '../utils/date'

interface AISystem {
  id: number
  name: string
  use_case: string | null
  sector: string | null
  risk_level: string | null
  compliance_status: string
  /** 0 to 100, null until the system has been assessed */
  compliance_score: number | null
  /** The list endpoint does not send these two. The single-system endpoint does. */
  description?: string | null
  updated_at?: string | null
}

type SystemRecord = Pick<AISystem, 'name' | 'description' | 'use_case' | 'sector'>

type SystemFields = { name: string; description: string; use_case: string; sector: string }

const EMPTY_FORM: SystemFields = { name: '', description: '', use_case: '', sector: '' }

const toFields = (system: SystemRecord): SystemFields => ({
  name: system.name,
  description: system.description ?? '',
  use_case: system.use_case ?? '',
  sector: system.sector ?? '',
})

const SECTORS = ['HR Tech', 'Finance', 'Healthcare', 'Education', 'Legal', 'Marketing', 'Other']

const USE_CASES = [
  'CV Screening',
  'Candidate Ranking',
  'Performance Evaluation',
  'Credit Scoring',
  'Risk Assessment',
  'Customer Service',
  'Content Generation',
  'Other',
]

const SORT_OPTIONS = [
  { value: 'created_at', label: 'Sort by date added' },
  { value: 'name', label: 'Sort by name' },
  { value: 'risk_level', label: 'Sort by risk tier' },
  { value: 'compliance_score', label: 'Sort by score' },
]

/** A stored value that isn't in the list stays selectable, so saving keeps it. */
function withCurrent(options: string[], current: string) {
  return current && !options.includes(current) ? [current, ...options] : options
}

/** The message the API sent back, or the fallback when there isn't one. */
function apiErrorMessage(error: unknown, fallback: string): string {
  if (isAxiosError(error)) {
    const detail: unknown = error.response?.data?.detail
    if (typeof detail === 'string' && detail) return detail
    if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') return detail[0].msg
  }
  return fallback
}

/**
 * Modal on the native <dialog> element: the page behind it is inert, focus
 * moves to the first control and Escape closes it. Mount it to open it,
 * unmount it to close it; focus then goes back to whatever opened it.
 */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    return () => {
      dialog?.close()
      opener?.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Escape: let React state do the closing so the two never disagree
        e.preventDefault()
        onClose()
      }}
      onClose={() => {
        // Closed without a cancel event. Skip the late close event that
        // StrictMode's remount leaves behind, when the dialog is open again.
        if (!ref.current?.open) onClose()
      }}
      className="sheet m-auto w-[calc(100%-2rem)] max-w-md p-6 text-ink backdrop:bg-black/40"
    >
      <h2 id={titleId} className="display text-lg leading-tight">
        {title}
      </h2>
      {children}
    </dialog>
  )
}

/** The fields shared by the add and edit dialogs. */
function SystemForm({
  value,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
  pendingLabel,
  pending,
  error,
}: {
  value: SystemFields
  onChange: (value: SystemFields) => void
  onSubmit: () => void
  onCancel: () => void
  submitLabel: string
  pendingLabel: string
  pending: boolean
  error: string | null
}) {
  const id = useId()
  const set =
    (key: keyof SystemFields) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      onChange({ ...value, [key]: e.target.value })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="mt-5 space-y-4"
    >
      <div>
        <label htmlFor={`${id}-name`} className="label">
          Name
        </label>
        <input
          id={`${id}-name`}
          type="text"
          required
          autoFocus
          value={value.name}
          onChange={set('name')}
          className="field"
          placeholder="For example, CV screening model"
        />
      </div>
      <div>
        <label htmlFor={`${id}-description`} className="label">
          Description <span className="font-normal text-muted">(optional)</span>
        </label>
        <textarea
          id={`${id}-description`}
          rows={3}
          value={value.description}
          onChange={set('description')}
          className="field"
          placeholder="What it does, in a sentence or two"
        />
      </div>
      <div>
        <label htmlFor={`${id}-sector`} className="label">
          Sector <span className="font-normal text-muted">(optional)</span>
        </label>
        <select id={`${id}-sector`} value={value.sector} onChange={set('sector')} className="field">
          <option value="">Select a sector</option>
          {withCurrent(SECTORS, value.sector).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-use-case`} className="label">
          Use case <span className="font-normal text-muted">(optional)</span>
        </label>
        <select id={`${id}-use-case`} value={value.use_case} onChange={set('use_case')} className="field">
          <option value="">Select a use case</option>
          {withCurrent(USE_CASES, value.use_case).map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onCancel} className="btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? pendingLabel : submitLabel}
        </button>
      </div>
    </form>
  )
}

/**
 * Edit form for one system. The list leaves out the description, so this
 * loads the full record first and fills the form from it.
 */
function EditSystemForm({
  systemId,
  onSubmit,
  onCancel,
  pending,
  error,
}: {
  systemId: number
  onSubmit: (fields: SystemFields) => void
  onCancel: () => void
  pending: boolean
  error: string | null
}) {
  const detail = useQuery({
    queryKey: ['ai-system', String(systemId)],
    queryFn: (): Promise<SystemRecord> => aiSystemsApi.get(systemId),
    // Queries stay fresh for 5 minutes app-wide, and a cached copy can be
    // older than the last save, so always read the stored record again
    refetchOnMount: 'always',
  })
  const [draft, setDraft] = useState<SystemFields | null>(null)
  if (draft === null && detail.isSuccess && detail.isFetchedAfterMount) {
    setDraft(toFields(detail.data))
  }

  if (draft) {
    return (
      <SystemForm
        value={draft}
        onChange={setDraft}
        onSubmit={() => onSubmit(draft)}
        onCancel={onCancel}
        submitLabel="Save changes"
        pendingLabel="Saving…"
        pending={pending}
        error={error}
      />
    )
  }

  if (detail.isError) {
    return (
      <div className="mt-4">
        <p role="alert" className="field-error">
          {apiErrorMessage(detail.error, 'This system couldn’t be loaded.')}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={() => detail.refetch()} className="btn-primary">
            Try again
          </button>
        </div>
      </div>
    )
  }

  return <Spinner label="Loading details" className="mt-5" />
}

export default function AISystems() {
  const queryClient = useQueryClient()
  const [showModal, setShowModal] = useState(false)
  const [formData, setFormData] = useState(EMPTY_FORM)
  const [searchTerm, setSearchTerm] = useState('')
  const [riskFilter, setRiskFilter] = useState('')
  const [complianceFilter, setComplianceFilter] = useState('')
  // "Not ready" is every status except compliant. The API filters on one
  // status at a time, so this one applies to the rows of the loaded page.
  const [notReady, setNotReady] = useState(false)
  const [sortBy, setSortBy] = useState('created_at')
  const [order, setOrder] = useState('desc')
  const [systemToEdit, setSystemToEdit] = useState<AISystem | null>(null)
  const [systemToDelete, setSystemToDelete] = useState<AISystem | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [exporting, setExporting] = useState(false)

  const handleExport = async () => {
    setExporting(true)
    try {
      // Guarantee the loading state is visible for at least 1 second
      const minDelay = new Promise((r) => setTimeout(r, 1000))
      const fetchExport = async () => {
        return aiSystemsApi.exportCsv()
      }
      const [blob] = await Promise.all([fetchExport(), minDelay])
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'ai_systems.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Export failed:', error)
    } finally {
      setExporting(false)
    }
  }

  const limit = 10

  const {
    data: systemsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['ai-systems', sortBy, order, currentPage, riskFilter, complianceFilter, searchTerm],
    queryFn: () =>
      aiSystemsApi.list({
        sort_by: sortBy,
        order,
        page: currentPage,
        limit,
        search: searchTerm || undefined,
        risk_level: riskFilter || undefined,
        compliance_status: complianceFilter || undefined,
      }),
  })
  const systems = (systemsData ?? []) as AISystem[]

  const createMutation = useMutation({
    mutationFn: aiSystemsApi.create,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
      setShowModal(false)
      setFormData(EMPTY_FORM)
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, fields: { name, description, use_case, sector } }: { id: number; fields: SystemFields }) =>
      aiSystemsApi.update(id, { name, description, use_case, sector }),
    onSuccess: (updated, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
      // The assessment page reads this record too
      queryClient.setQueryData(['ai-system', String(id)], updated)
      notify.success('Saved')
      setSystemToEdit(null)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: aiSystemsApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
      setSystemToDelete(null)
    },
  })

  // Closing a dialog drops a failed attempt's error so it doesn't show next time
  const closeAddDialog = () => {
    setShowModal(false)
    if (createMutation.isError) createMutation.reset()
  }
  const closeEditDialog = () => {
    setSystemToEdit(null)
    if (updateMutation.isError) updateMutation.reset()
  }
  const closeDeleteDialog = () => {
    setSystemToDelete(null)
    if (deleteMutation.isError) deleteMutation.reset()
  }

  const visibleSystems = notReady
    ? systems.filter((s) => s.compliance_status !== 'compliant')
    : systems
  const hasFilters = Boolean(searchTerm || riskFilter || complianceFilter || notReady)
  const hasNextPage = systems.length >= limit
  const showUpdated = visibleSystems.some((s) => s.updated_at)

  // Every filter change goes back to page 1 (issue #632)
  const showAll = () => {
    setRiskFilter('')
    setNotReady(false)
    setCurrentPage(1)
  }
  const showHighRisk = () => {
    setRiskFilter('high')
    setNotReady(false)
    setCurrentPage(1)
  }
  const showNotReady = () => {
    setRiskFilter('')
    setComplianceFilter('')
    setNotReady(true)
    setCurrentPage(1)
  }
  const clearFilters = () => {
    setSearchTerm('')
    setRiskFilter('')
    setComplianceFilter('')
    setNotReady(false)
    setCurrentPage(1)
  }

  // The list endpoint returns one page and no total, so counts only show
  // when that page holds every system and no risk or status filter narrows
  // it. A count taken from part of the list would understate the real one.
  const countsKnown =
    !isLoading && !isError && currentPage === 1 && !hasNextPage && !riskFilter && !complianceFilter

  const chips = [
    {
      label: 'All',
      count: systems.length,
      pressed: !riskFilter && !notReady,
      onClick: showAll,
    },
    {
      label: 'High risk',
      count: systems.filter((s) => s.risk_level?.toLowerCase() === 'high').length,
      pressed: riskFilter === 'high' && !notReady,
      onClick: showHighRisk,
    },
    {
      label: 'Not ready',
      count: systems.filter((s) => s.compliance_status !== 'compliant').length,
      pressed: notReady,
      onClick: showNotReady,
    },
  ]

  const exportButton = (
    <button type="button" onClick={handleExport} disabled={exporting} className="btn-secondary">
      <Download className="h-4 w-4" aria-hidden="true" />
      {exporting ? 'Exporting…' : 'Export CSV'}
    </button>
  )

  const addButton = (
    <button type="button" onClick={() => setShowModal(true)} className="btn-primary">
      <Plus className="h-4 w-4" aria-hidden="true" />
      Add AI system
    </button>
  )

  return (
    <div>
      <PageHeader
        title="AI systems"
        subtitle="Everything your company runs that uses AI, and where each one stands."
        actions={
          <>
            {exportButton}
            {addButton}
          </>
        }
      />

      <div className="mb-4 space-y-3">
        <div role="group" aria-label="Quick filters" className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.onClick}
              aria-pressed={chip.pressed}
              className="chip"
            >
              {chip.label}
              {countsKnown && <span className="tabular-nums opacity-70">{chip.count}</span>}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[14rem] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search AI systems"
              placeholder="Search by name or description"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value)
                setCurrentPage(1)
              }}
              className="field pl-9"
            />
          </div>
          <select
            aria-label="Risk tier"
            value={riskFilter}
            onChange={(e) => {
              setRiskFilter(e.target.value)
              setCurrentPage(1)
            }}
            className="field w-auto"
          >
            <option value="">All risk tiers</option>
            {RISK_ORDER.map((level) => (
              <option key={level} value={level}>
                {RISK[level].label}
              </option>
            ))}
          </select>
          <select
            aria-label="Status"
            value={complianceFilter}
            onChange={(e) => {
              setComplianceFilter(e.target.value)
              // A specific status replaces the "Not ready" chip
              if (e.target.value) setNotReady(false)
              setCurrentPage(1)
            }}
            className="field w-auto"
          >
            <option value="">All statuses</option>
            {Object.entries(STATUS).map(([value, meta]) => (
              <option key={value} value={value}>
                {meta.label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <select
              id="sort-by-select"
              aria-label="Sort by"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="field w-auto"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              id="sort-order-select"
              aria-label="Sort order"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              className="field w-auto"
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="btn-ghost btn-sm">
              <X className="h-4 w-4" aria-hidden="true" />
              Clear filters
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div>
          <p role="status" className="sr-only">
            Loading AI systems
          </p>
          <SkeletonRows rows={5} />
        </div>
      ) : isError ? (
        <ErrorState
          title="Unable to load AI systems"
          message={error instanceof Error ? error.message : 'Please try again.'}
          onRetry={() => refetch()}
        />
      ) : visibleSystems.length === 0 ? (
        hasFilters ? (
          <Empty
            icon={SearchX}
            title="No matching AI systems"
            message="Try adjusting your filters or search term."
          />
        ) : (
          <Empty
            icon={Bot}
            title="No AI systems yet"
            message="Add your first AI system to start tracking compliance."
            action={
              <>
                {exportButton}
                {addButton}
              </>
            }
          />
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">AI systems</caption>
            <thead className="meta">
              <tr className="border-b border-line-strong">
                <th scope="col" className="whitespace-nowrap py-2 pr-4 text-left font-normal">
                  System
                </th>
                <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal md:table-cell">
                  Risk tier
                </th>
                <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal md:table-cell">
                  Status
                </th>
                <th scope="col" className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal md:table-cell">
                  Score
                </th>
                {showUpdated && (
                  <th
                    scope="col"
                    className="hidden whitespace-nowrap py-2 pr-4 text-left font-normal 2xl:table-cell"
                  >
                    Updated
                  </th>
                )}
                <th scope="col" className="hidden py-2 md:table-cell">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleSystems.map((system) => {
                const context = [system.use_case, system.sector].filter(Boolean).join(' · ')
                const score =
                  system.compliance_score == null ? null : Math.round(system.compliance_score)
                // Rendered twice: under the name below md, in its own column from md
                const actions = (
                  <div className="flex items-center gap-0.5">
                    <Link to={`/classification/${system.id}`} className="link mr-1 rounded px-1.5 py-1">
                      {system.risk_level ? 'Reassess' : 'Assess'}
                      <span className="sr-only"> {system.name}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => setSystemToEdit(system)}
                      aria-label={`Edit ${system.name}`}
                      className="btn-icon h-8 w-8"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSystemToDelete(system)}
                      aria-label={`Delete ${system.name}`}
                      className="btn-icon h-8 w-8 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )
                return (
                  <tr key={system.id} className="border-t border-line">
                    <td className="py-3 md:pr-4">
                      <p className="font-medium leading-snug text-ink [overflow-wrap:anywhere]">
                        {system.name}
                      </p>
                      {context && <p className="meta mt-0.5 leading-snug">{context}</p>}
                      {system.description && (
                        <p className="meta mt-0.5 line-clamp-2 leading-snug">{system.description}</p>
                      )}
                      {/* Below md the other columns are hidden, so the name gets the full
                          width and their content sits under it */}
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 md:hidden">
                        <RiskBadge level={system.risk_level} />
                        <ComplianceStatus status={system.compliance_status} />
                        {score !== null && <span className="meta tabular-nums">Score {score}%</span>}
                      </div>
                      <div className="-ml-1.5 mt-1 md:hidden">{actions}</div>
                    </td>
                    <td className="hidden w-px whitespace-nowrap py-3 pr-4 md:table-cell">
                      <RiskBadge level={system.risk_level} />
                    </td>
                    <td className="hidden w-px whitespace-nowrap py-3 pr-4 md:table-cell">
                      <ComplianceStatus status={system.compliance_status} />
                    </td>
                    <td className="hidden w-px whitespace-nowrap py-3 pr-4 md:table-cell">
                      {score === null ? (
                        <span className="block w-10 text-right text-muted">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not scored yet</span>
                        </span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="w-10 text-right tabular-nums">{score}%</span>
                          <div className="hidden w-14 xl:block">
                            <ProgressBar
                              value={score}
                              max={100}
                              tone={statusMeta(system.compliance_status).tone}
                              label={`Compliance score ${score} out of 100`}
                            />
                          </div>
                        </div>
                      )}
                    </td>
                    {showUpdated && (
                      <td className="hidden w-px whitespace-nowrap py-3 pr-4 tabular-nums text-muted 2xl:table-cell">
                        {system.updated_at
                          ? formatDistanceToNow(parseServerDate(system.updated_at), { addSuffix: true })
                          : '—'}
                      </td>
                    )}
                    <td className="hidden w-px whitespace-nowrap py-3 md:table-cell">
                      <div className="flex justify-end">{actions}</div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {(currentPage > 1 || hasNextPage) && (
        <nav aria-label="Pages" className="flex items-center justify-between border-t border-line pt-4">
          <button
            type="button"
            onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
            disabled={currentPage === 1}
            className="btn-secondary btn-sm"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Previous
          </button>
          <span className="meta tabular-nums">Page {currentPage}</span>
          <button
            type="button"
            onClick={() => setCurrentPage((prev) => prev + 1)}
            disabled={!hasNextPage}
            className="btn-secondary btn-sm"
          >
            Next
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      )}

      {systemToDelete && (
        <Dialog title="Delete AI system" onClose={closeDeleteDialog}>
          <p className="mt-2 text-muted">
            Are you sure you want to delete{' '}
            <span className="font-medium text-ink [overflow-wrap:anywhere]">{systemToDelete.name}</span>? This
            cannot be undone.
          </p>
          {deleteMutation.isError && (
            <p role="alert" className="field-error">
              {apiErrorMessage(deleteMutation.error, 'The system couldn’t be deleted. Try again.')}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={closeDeleteDialog} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => deleteMutation.mutate(systemToDelete.id)}
              disabled={deleteMutation.isPending}
              className="btn-danger"
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </Dialog>
      )}

      {systemToEdit && (
        <Dialog title="Edit AI system" onClose={closeEditDialog}>
          <EditSystemForm
            systemId={systemToEdit.id}
            onSubmit={(fields) => updateMutation.mutate({ id: systemToEdit.id, fields })}
            onCancel={closeEditDialog}
            pending={updateMutation.isPending}
            error={
              updateMutation.isError
                ? apiErrorMessage(updateMutation.error, 'Your changes couldn’t be saved. Try again.')
                : null
            }
          />
        </Dialog>
      )}

      {showModal && (
        <Dialog title="Add AI system" onClose={closeAddDialog}>
          <SystemForm
            value={formData}
            onChange={setFormData}
            onSubmit={() => createMutation.mutate(formData)}
            onCancel={closeAddDialog}
            submitLabel="Add system"
            pendingLabel="Adding…"
            pending={createMutation.isPending}
            error={
              createMutation.isError
                ? apiErrorMessage(createMutation.error, 'The system couldn’t be added. Try again.')
                : null
            }
          />
        </Dialog>
      )}
    </div>
  )
}
