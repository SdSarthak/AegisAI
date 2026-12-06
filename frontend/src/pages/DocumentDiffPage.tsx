import { Fragment, useState, useEffect } from 'react'
import { useParams, useLocation, Link } from 'react-router-dom'
import { GitCompare } from 'lucide-react'
import clsx from 'clsx'
import { documentsApi } from '../services/api'
import { parseServerDate } from '../utils/date'
import { Empty, ErrorState, PageHeader, SkeletonRows } from '../components/ui'

interface Version {
  id: number
  document_id: number
  version_number: string
  created_at: string
  regeneration_reason: string | null
}

interface VersionWithContent extends Version {
  content: string
}

interface DiffHunkLine {
  type: 'context' | 'added' | 'removed'
  content: string
}

interface DiffHunk {
  old_start: number
  old_count: number
  new_start: number
  new_count: number
  lines: DiffHunkLine[]
}

interface DiffData {
  v1: VersionWithContent
  v2: VersionWithContent
  hunks: DiffHunk[]
}

type CellType = DiffHunkLine['type'] | 'empty' | 'gap'

interface SplitCell {
  lineNum: number | null
  content: string
  type: CellType
}

/* Added lines on ok, removed on danger, unchanged lines muted. */
const LINE_BG: Record<CellType, string> = {
  added: 'bg-ok/10',
  removed: 'bg-danger/10',
  context: '',
  empty: 'bg-surface-2/60',
  gap: 'bg-surface-2',
}

const MARKER: Record<CellType, string> = {
  added: '+',
  removed: '−',
  context: '',
  empty: '',
  gap: '',
}

const MARKER_TEXT: Record<CellType, string> = {
  added: 'text-ok',
  removed: 'text-danger',
  context: '',
  empty: '',
  gap: '',
}

const SKELETON_WIDTHS = ['68%', '92%', '55%', '84%', '73%', '96%', '61%', '79%', '88%', '52%', '70%', '83%']

function lineText(type: CellType): string {
  return type === 'added' || type === 'removed' ? 'text-ink' : 'text-muted'
}

function formatDate(value: string): string {
  return parseServerDate(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function formatDateTime(value: string): string {
  return parseServerDate(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function countChanges(hunks: DiffHunk[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.type === 'added') added += 1
      else if (line.type === 'removed') removed += 1
    }
  }
  return { added, removed }
}

function buildSplitRows(hunks: DiffHunk[]): { old: SplitCell; new: SplitCell }[] {
  const empty: SplitCell = { lineNum: null, content: '', type: 'empty' }
  const rows: { old: SplitCell; new: SplitCell }[] = []

  for (const hunk of hunks) {
    if (rows.length > 0) {
      const gap: SplitCell = { lineNum: null, content: '⋯', type: 'gap' }
      rows.push({ old: gap, new: gap })
    }
    let oldLineNum = hunk.old_start
    let newLineNum = hunk.new_start
    for (const line of hunk.lines) {
      if (line.type === 'added') {
        rows.push({ old: empty, new: { lineNum: newLineNum++, content: line.content, type: 'added' } })
      } else if (line.type === 'removed') {
        rows.push({ old: { lineNum: oldLineNum++, content: line.content, type: 'removed' }, new: empty })
      } else {
        rows.push({
          old: { lineNum: oldLineNum++, content: line.content, type: 'context' },
          new: { lineNum: newLineNum++, content: line.content, type: 'context' },
        })
      }
    }
  }
  return rows
}

function SplitHalf({ cell, divider = false }: { cell: SplitCell; divider?: boolean }) {
  return (
    <>
      <span className={clsx('select-none border-r border-line px-2 text-right text-muted', LINE_BG[cell.type])}>
        {cell.lineNum ?? ''}
      </span>
      <span className={clsx('flex min-w-0 gap-2 px-2', LINE_BG[cell.type], divider && 'border-r border-line')}>
        <span className={clsx('w-3 flex-none select-none text-center', MARKER_TEXT[cell.type])}>
          {MARKER[cell.type]}
        </span>
        <span className={clsx('min-w-0 whitespace-pre-wrap break-all', lineText(cell.type))}>{cell.content}</span>
      </span>
    </>
  )
}

function NoDifferences() {
  return <p className="px-5 py-8 text-muted">No differences. The two versions are identical.</p>
}

function HunkViewer({
  hunks,
  viewType,
  oldLabel,
  newLabel,
}: {
  hunks: DiffHunk[]
  viewType: 'split' | 'unified'
  oldLabel: string
  newLabel: string
}) {
  if (hunks.length === 0) {
    return <NoDifferences />
  }

  if (viewType === 'unified') {
    return (
      <div className="font-mono text-[0.8125rem] leading-6">
        <div className="flex flex-wrap gap-x-5 border-b border-line px-4 py-2 font-sans text-xs text-muted">
          <span>
            <span className="font-mono text-danger">−</span> {oldLabel}
          </span>
          <span>
            <span className="font-mono text-ok">+</span> {newLabel}
          </span>
        </div>
        {hunks.map((hunk, hi) => (
          <div key={hi} className={clsx(hi > 0 && 'border-t border-line')}>
            <div className="border-b border-line bg-surface-2 px-4 py-1 text-xs text-muted">
              @@ -{hunk.old_start},{hunk.old_count} +{hunk.new_start},{hunk.new_count} @@
            </div>
            {hunk.lines.map((line, li) => (
              <div key={li} className={clsx('flex gap-3 px-4', LINE_BG[line.type])}>
                <span className={clsx('w-3 flex-none select-none text-center', MARKER_TEXT[line.type])}>
                  {MARKER[line.type]}
                </span>
                <span className={clsx('min-w-0 whitespace-pre-wrap break-all', lineText(line.type))}>
                  {line.content}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    )
  }

  const rows = buildSplitRows(hunks)

  return (
    <div className="grid grid-cols-[3rem_minmax(0,1fr)_3rem_minmax(0,1fr)] font-mono text-[0.8125rem] leading-6">
      <div className="col-span-2 border-b border-r border-line px-3 py-2 font-sans text-xs text-muted">
        {oldLabel}
      </div>
      <div className="col-span-2 border-b border-line px-3 py-2 font-sans text-xs text-muted">{newLabel}</div>
      {rows.map((row, i) => (
        <Fragment key={i}>
          <SplitHalf cell={row.old} divider />
          <SplitHalf cell={row.new} />
        </Fragment>
      ))}
    </div>
  )
}

function VersionPicker({
  id,
  label,
  value,
  versions,
  onChange,
}: {
  id: string
  label: string
  value: number | null
  versions: Version[]
  onChange: (value: number) => void
}) {
  const selected = versions.find((v) => v.id === value)
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))} className="field">
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {`Version ${v.version_number} · ${formatDate(v.created_at)}`}
          </option>
        ))}
      </select>
      {selected && (
        <p className="hint">
          Created {formatDateTime(selected.created_at)}
          {selected.regeneration_reason && `. Reason: ${selected.regeneration_reason}`}
        </p>
      )}
    </div>
  )
}

export default function DocumentDiffPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const [versions, setVersions] = useState<Version[]>([])
  const [versionsLoaded, setVersionsLoaded] = useState(false)
  const [v1, setV1] = useState<number | null>(null)
  const [v2, setV2] = useState<number | null>(null)
  const [diffData, setDiffData] = useState<DiffData | null>(null)
  const [viewType, setViewType] = useState<'split' | 'unified'>('split')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    documentsApi.getVersions(Number(id))
      .then((data: Version[]) => {
        const list = Array.isArray(data) ? data : []
        setVersions(list)
        if (list.length >= 2) {
          setV1(list[list.length - 2].id)
          setV2(list[list.length - 1].id)
        }
      })
      .catch(() => setError('Couldn’t load the versions of this document'))
      .finally(() => setVersionsLoaded(true))
  }, [id])

  useEffect(() => {
    if (!v1 || !v2 || !id) return
    setLoading(true)
    setError(null)
    documentsApi.getDiff(Number(id), v1, v2)
      .then((data: DiffData) => setDiffData(data))
      .catch(() => setError('Couldn’t compare these versions'))
      .finally(() => setLoading(false))
  }, [v1, v2, id])

  // The documents list passes the title along; a direct visit falls back to the id.
  const stateTitle = (location.state as { title?: unknown } | null)?.title
  const docTitle = typeof stateTitle === 'string' && stateTitle.trim() ? stateTitle : `Document ${id ?? ''}`.trim()

  const header = (
    <PageHeader
      crumbs={[{ label: 'Documents', to: '/documents' }, { label: docTitle }]}
      title="Compare versions"
      subtitle="Pick two versions of this document to see what changed."
    />
  )

  if (error && versions.length === 0) {
    return (
      <div>
        {header}
        <ErrorState title={error} message="The document may have been deleted, or the server may be unavailable." />
        <Link to="/documents" className="link mt-4 inline-block">
          Back to documents
        </Link>
      </div>
    )
  }

  if (!versionsLoaded) {
    return (
      <div>
        {header}
        <span role="status" className="sr-only">
          Loading versions
        </span>
        <SkeletonRows rows={3} />
      </div>
    )
  }

  if (versions.length < 2) {
    return (
      <div>
        {header}
        <Empty
          icon={GitCompare}
          title="Nothing to compare yet"
          message="Comparing needs at least two versions of this document."
          action={
            <Link to="/documents" className="btn-secondary">
              Back to documents
            </Link>
          }
        />
      </div>
    )
  }

  const changes = diffData ? countChanges(diffData.hunks) : null

  return (
    <div>
      {header}

      <div className="mb-6 grid max-w-3xl gap-4 sm:grid-cols-2">
        <VersionPicker id="diff-from" label="From" value={v1} versions={versions} onChange={setV1} />
        <VersionPicker id="diff-to" label="To" value={v2} versions={versions} onChange={setV2} />
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState title={error} />
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="meta">
          {!loading && changes && (changes.added > 0 || changes.removed > 0) && (
            <>
              <span className="font-medium text-ok">{changes.added}</span>{' '}
              {changes.added === 1 ? 'line' : 'lines'} added,{' '}
              <span className="font-medium text-danger">{changes.removed}</span> removed
            </>
          )}
        </p>
        <div role="group" aria-label="Layout" className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewType('split')}
            aria-pressed={viewType === 'split'}
            className="chip"
          >
            Side by side
          </button>
          <button
            type="button"
            onClick={() => setViewType('unified')}
            aria-pressed={viewType === 'unified'}
            className="chip"
          >
            Inline
          </button>
        </div>
      </div>

      {loading ? (
        <div className="sheet space-y-2.5 p-5">
          <span role="status" className="sr-only">
            Loading changes
          </span>
          {SKELETON_WIDTHS.map((width, i) => (
            <div key={i} aria-hidden="true" className="skeleton h-3.5" style={{ width }} />
          ))}
        </div>
      ) : diffData ? (
        <div className="sheet overflow-hidden">
          <HunkViewer
            hunks={diffData.hunks}
            viewType={viewType}
            oldLabel={`Version ${diffData.v1.version_number}`}
            newLabel={`Version ${diffData.v2.version_number}`}
          />
        </div>
      ) : null}
    </div>
  )
}
