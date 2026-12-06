import { useId, useRef, useState, type DragEvent } from 'react'
import { Link } from 'react-router-dom'
import { isAxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { ExternalLink, FileText, Library as LibraryIcon, MessageCircleQuestion, Trash2, UploadCloud, X } from 'lucide-react'

import { ragApi, type RagHistoryItem, type RagLibraryDocument } from '../services/api'
import { useAuthStore } from '../stores/authStore'
import Dialog from '../components/Dialog'
import { Empty, ErrorState, PageHeader, SkeletonRows, Spinner } from '../components/ui'
import { apiErrorMessage, apiErrorStatus, detailMessage } from '../utils/apiError'
import { parseServerDate } from '../utils/date'
import { formatBytes } from '../utils/download'
import { notify } from '../utils/toast'

/** Files picked for one upload; the backend checks RAG_MAX_FILES_PER_REQUEST too. */
const MAX_FILES = 10
/**
 * The largest file, and the most sent in one request. The hosted site's proxy
 * refuses request bodies over about 4.5 MB, so files go up in groups that stay
 * under this. A self-hosted backend can allow more: set VITE_RAG_MAX_UPLOAD_MB.
 */
const MAX_UPLOAD_MB = Number(import.meta.env.VITE_RAG_MAX_UPLOAD_MB) || 4
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
const HISTORY_PAGE_SIZE = 10

/** The official AI Act text on EUR-Lex: a good first file for the library. */
const AI_ACT_PDF = 'https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=OJ:L_202401689'

function ago(value: string): string {
  const date = parseServerDate(value)
  return Number.isNaN(date.getTime()) ? '' : formatDistanceToNow(date, { addSuffix: true })
}

/** Split picked files into ones the API will take and the reasons the rest won't go. */
function checkFiles(files: File[]): { ok: File[]; problems: string[] } {
  const ok: File[] = []
  const problems: string[] = []
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.pdf')) problems.push(`${file.name} isn't a PDF.`)
    else if (file.size > MAX_UPLOAD_BYTES) problems.push(`${file.name} is over ${MAX_UPLOAD_MB} MB.`)
    else if (file.size === 0) problems.push(`${file.name} is empty.`)
    else ok.push(file)
  }
  return { ok, problems }
}

/** Group files so that no request carries more than MAX_UPLOAD_BYTES. */
function groupForUpload(files: File[]): File[][] {
  const groups: File[][] = []
  let group: File[] = []
  let size = 0
  for (const file of files) {
    if (group.length > 0 && size + file.size > MAX_UPLOAD_BYTES) {
      groups.push(group)
      group = []
      size = 0
    }
    group.push(file)
    size += file.size
  }
  if (group.length > 0) groups.push(group)
  return groups
}

const bytesOf = (files: File[]) => files.reduce((sum, file) => sum + file.size, 0)

/**
 * A gateway error or a timeout can come back while the server is still
 * reading the files, and a retry would then add them twice.
 */
function mayStillBeAdding(error: unknown): boolean {
  if (isAxiosError(error) && error.code === 'ECONNABORTED') return true
  const status = apiErrorStatus(error)
  return (status === 502 || status === 504) && !detailMessage(isAxiosError(error) ? error.response?.data?.detail : undefined)
}

const STILL_ADDING_MESSAGE =
  'The server took too long to answer and may still be adding the files. Check the list below in a minute before you try again.'

interface UploadStatus {
  /** Share of all the bytes sent so far, 0 to 1 */
  sent: number
  /** The current group is uploaded and the server is reading it */
  indexing: boolean
  part: number
  parts: number
}

function UploadForm() {
  const queryClient = useQueryClient()
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [problems, setProblems] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [status, setStatus] = useState<UploadStatus | null>(null)

  const upload = useMutation({
    mutationFn: async (picked: File[]) => {
      const groups = groupForUpload(picked)
      const total = bytesOf(picked) || 1
      let before = 0
      let added = 0
      let passages = 0
      for (let i = 0; i < groups.length; i += 1) {
        const group = groups[i]
        const groupBytes = bytesOf(group)
        const report = (fraction: number) =>
          setStatus({
            sent: (before + fraction * groupBytes) / total,
            indexing: fraction >= 1,
            part: i + 1,
            parts: groups.length,
          })
        report(0)
        const result = await ragApi.ingest(group, report)
        added += result.files_processed
        passages += result.chunks_created
        before += groupBytes
        // Take finished files off the list, so a retry after a later failure doesn't send them again
        setFiles((current) => current.filter((file) => !group.includes(file)))
      }
      return { added, passages }
    },
    onSuccess: ({ added, passages }) => {
      notify.success(
        `Added ${added} ${added === 1 ? 'file' : 'files'}. ` +
          `${passages.toLocaleString()} passages can now be cited.`,
      )
      setFiles([])
    },
    onError: (error) => {
      if (!mayStillBeAdding(error)) return
      // Look at the list again once the server has had time to finish
      for (const delay of [30_000, 90_000]) {
        window.setTimeout(() => queryClient.invalidateQueries({ queryKey: ['rag-documents'] }), delay)
      }
    },
    onSettled: () => {
      setStatus(null)
      // Earlier groups may be in even when a later one failed
      queryClient.invalidateQueries({ queryKey: ['rag-documents'] })
    },
  })

  const addFiles = (incoming: File[]) => {
    const { ok, problems: found } = checkFiles(incoming)
    // Drop exact repeats, then keep to the per-upload limit
    const merged = [...files]
    for (const file of ok) {
      if (!merged.some((f) => f.name === file.name && f.size === file.size)) merged.push(file)
    }
    if (merged.length > MAX_FILES) found.push(`Upload up to ${MAX_FILES} files at a time.`)
    setFiles(merged.slice(0, MAX_FILES))
    setProblems(found)
    if (upload.isError) upload.reset()
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (upload.isPending) return
    addFiles(Array.from(e.dataTransfer.files))
  }

  const uploading = upload.isPending
  const partNote = status && status.parts > 1 ? ` (part ${status.part} of ${status.parts})` : ''

  return (
    <section aria-labelledby={`${inputId}-title`} className="sheet p-4 sm:p-5">
      <h2 id={`${inputId}-title`} className="section-title">
        Add PDFs
      </h2>
      <p className="meta mt-0.5">
        Up to {MAX_FILES} files at a time, {MAX_UPLOAD_MB} MB each. Text PDFs work best: a scanned page has no
        text to search.
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!uploading) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={clsx(
          'mt-4 flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-7 text-center transition-colors',
          dragging ? 'border-brand bg-wash' : 'border-line-strong',
        )}
      >
        <UploadCloud className="h-6 w-6 text-muted" strokeWidth={1.75} aria-hidden="true" />
        <p className="text-sm text-ink">
          Drop PDFs here, or{' '}
          <label htmlFor={inputId} className="link cursor-pointer">
            choose files
          </label>
        </p>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          disabled={uploading}
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            // Let the same file be picked again after it is removed
            e.target.value = ''
          }}
          className="sr-only"
        />
      </div>

      {problems.length > 0 && (
        <ul role="alert" className="mt-3 space-y-1">
          {problems.map((problem) => (
            <li key={problem} className="field-error mt-0">
              {problem}
            </li>
          ))}
        </ul>
      )}

      {files.length > 0 && (
        <ul aria-label="Files to upload" className="mt-4">
          {files.map((file) => (
            <li key={`${file.name}-${file.size}`} className="rule-row py-2">
              <FileText className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-ink">{file.name}</span>
              <span className="meta tabular-nums">{formatBytes(file.size)}</span>
              <button
                type="button"
                onClick={() => setFiles((current) => current.filter((f) => f !== file))}
                disabled={uploading}
                aria-label={`Remove ${file.name} from the upload`}
                className="btn-icon h-8 w-8"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {upload.isError && (
        <p role="alert" className="field-error">
          {mayStillBeAdding(upload.error)
            ? STILL_ADDING_MESSAGE
            : apiErrorMessage(upload.error, 'The files couldn’t be added. Try again.')}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => upload.mutate(files)}
          disabled={files.length === 0 || uploading}
          className="btn-primary"
        >
          {uploading ? 'Adding…' : files.length > 1 ? `Add ${files.length} files` : 'Add to library'}
        </button>
        {uploading && (
          <Spinner
            label={
              status?.indexing
                ? `Reading the text and building the search index${partNote}`
                : `Uploading${status ? ` ${Math.round(status.sent * 100)}%` : ''}${partNote}`
            }
          />
        )}
      </div>
    </section>
  )
}

function DocumentList({
  onRemove,
  hasSharedIndex,
}: {
  onRemove: (doc: RagLibraryDocument) => void
  hasSharedIndex: boolean
}) {
  const documents = useQuery({ queryKey: ['rag-documents'], queryFn: ragApi.documents })

  if (documents.isLoading) {
    return (
      <>
        <span role="status" className="sr-only">
          Loading your library
        </span>
        <SkeletonRows rows={3} />
      </>
    )
  }
  if (documents.isError) {
    return (
      <ErrorState
        title="Couldn’t load your library"
        message={apiErrorMessage(documents.error, 'Check your connection, then try again.')}
        onRetry={() => documents.refetch()}
      />
    )
  }

  const items = documents.data?.items ?? []
  if (items.length === 0 && hasSharedIndex) {
    return (
      <Empty
        icon={LibraryIcon}
        title="No files of your own yet"
        message="The EU AI Act is already searched for every question. Add guidance, standards or your own policies as PDFs, and answers can cite them too."
      />
    )
  }
  if (items.length === 0) {
    return (
      <Empty
        icon={LibraryIcon}
        title="Your library is empty"
        message="Add the AI Act, guidance or your own policies as PDFs. Each answer cites the file it comes from."
        action={
          <a href={AI_ACT_PDF} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">
            Get the AI Act PDF from EUR-Lex
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        }
      />
    )
  }

  return (
    <ul aria-label="Files in your library" className="border-b border-line">
      {items.map((doc) => (
        <li key={doc.id} className="rule-row py-3.5">
          <FileText className="h-5 w-5 flex-none text-ink" strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-ink [overflow-wrap:anywhere]">{doc.original_filename}</p>
            <p className="meta">
              {formatBytes(doc.file_size_bytes)} · {doc.chunks_count.toLocaleString()}{' '}
              {doc.chunks_count === 1 ? 'passage' : 'passages'} · Added {ago(doc.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRemove(doc)}
            aria-label={`Remove ${doc.original_filename}`}
            title="Remove"
            className="btn-icon hover:text-danger"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function QuestionLog({ canClearCache }: { canClearCache: boolean }) {
  const [pages, setPages] = useState(1)
  const history = useQuery({
    queryKey: ['rag-history', pages],
    queryFn: async () => {
      // One request per page, newest first, so "Show more" keeps what is already on screen
      const all: RagHistoryItem[] = []
      for (let page = 1; page <= pages; page += 1) {
        const result = await ragApi.history(page, HISTORY_PAGE_SIZE)
        all.push(...result.results)
        if (result.results.length < HISTORY_PAGE_SIZE) return { items: all, more: false }
      }
      return { items: all, more: true }
    },
    placeholderData: (previous) => previous,
  })

  const clearOne = useMutation({
    mutationFn: ragApi.clearCachedQuestion,
    onSuccess: (result) =>
      notify.success(result.entries_deleted > 0 ? 'Cached answer cleared' : 'That question had no cached answer'),
    onError: (error) => notify.error(apiErrorMessage(error, 'The cached answer couldn’t be cleared.')),
  })

  if (history.isLoading) return <SkeletonRows rows={2} />
  if (history.isError) {
    return (
      <ErrorState
        title="Couldn’t load your questions"
        message={apiErrorMessage(history.error, 'Try again in a moment.')}
        onRetry={() => history.refetch()}
      />
    )
  }

  const items = history.data?.items ?? []
  if (items.length === 0) {
    return <p className="border-t border-line py-4 text-sm text-muted">No questions yet.</p>
  }

  return (
    <>
      <ul aria-label="Questions you asked" className="border-b border-line">
        {items.map((item) => (
          <li key={item.id} className="rule-row flex-wrap gap-y-1 py-2.5">
            <span className="w-28 flex-none text-sm tabular-nums text-ink">{ago(item.created_at)}</span>
            <span className="min-w-0 flex-1 text-sm text-muted">
              {item.answer_length ? `${item.answer_length.toLocaleString()}-character answer` : 'No answer'}
              {' · '}
              {item.source_count} {item.source_count === 1 ? 'source' : 'sources'}
            </span>
            <code className="font-mono text-xs text-muted" title={item.question_hash}>
              {item.question_hash.slice(0, 10)}
            </code>
            {canClearCache && (
              <button
                type="button"
                onClick={() => clearOne.mutate(item.question_hash)}
                disabled={clearOne.isPending}
                className="btn-ghost btn-sm"
              >
                Clear cached answer
              </button>
            )}
          </li>
        ))}
      </ul>
      {history.data?.more && (
        <button
          type="button"
          onClick={() => setPages((n) => n + 1)}
          disabled={history.isFetching}
          className="btn-secondary btn-sm mt-3"
        >
          {history.isFetching ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  )
}

const WEAK_THRESHOLDS = [
  { value: 0.1, label: 'More than 10%' },
  { value: 0.3, label: 'More than 30%' },
  { value: 0.5, label: 'More than half' },
]

/** Scale plan: feedback on answers, grouped by the source they cited, and the answer cache. */
function Maintenance() {
  const [threshold, setThreshold] = useState(0.3)
  const weak = useQuery({ queryKey: ['rag-weak-sources', threshold], queryFn: () => ragApi.weakSources(threshold) })
  const clearAll = useMutation({
    mutationFn: ragApi.clearCache,
    onSuccess: (result) =>
      notify.success(
        result.entries_deleted > 0
          ? `Cleared ${result.entries_deleted} cached ${result.entries_deleted === 1 ? 'entry' : 'entries'}`
          : 'The cache was already empty',
      ),
    onError: (error) => notify.error(apiErrorMessage(error, 'The cache couldn’t be cleared.')),
  })

  const rows = weak.data?.low_quality_chunks ?? []

  return (
    <section aria-labelledby="library-maintenance-title" className="mt-10">
      <h2 id="library-maintenance-title" className="section-title">
        Answer quality
      </h2>
      <p className="meta mt-0.5 max-w-[62ch]">
        Sources that answers were voted down for. A source that keeps coming up here may be out of date, or split
        badly by the PDF’s layout.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label htmlFor="weak-threshold" className="text-sm text-ink">
          Voted down in
        </label>
        <select
          id="weak-threshold"
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          className="field w-auto"
        >
          {WEAK_THRESHOLDS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="meta">of answers that cited it</span>
      </div>

      <div className="mt-3">
        {weak.isLoading ? (
          <SkeletonRows rows={2} />
        ) : weak.isError ? (
          <ErrorState
            title="Couldn’t load the feedback"
            message={apiErrorMessage(weak.error, 'Try again in a moment.')}
            onRetry={() => weak.refetch()}
          />
        ) : rows.length === 0 ? (
          <p className="border-t border-line py-4 text-sm text-muted">No source is above that line.</p>
        ) : (
          <ul aria-label="Sources voted down" className="border-b border-line">
            {rows.map((row) => (
              <li key={row.chunk} className="rule-row py-2.5">
                <span className="min-w-0 flex-1 text-sm text-ink [overflow-wrap:anywhere]">{row.chunk}</span>
                <span className="meta whitespace-nowrap tabular-nums">
                  {row.thumbs_down} of {row.total} votes down
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="max-w-[56ch] text-sm text-muted">
          Answers through the API are cached. Clear the cache after you change the library, so the next answer reads
          it again.
        </p>
        <button
          type="button"
          onClick={() => clearAll.mutate()}
          disabled={clearAll.isPending}
          className="btn-secondary btn-sm"
        >
          {clearAll.isPending ? 'Clearing…' : 'Clear cached answers'}
        </button>
      </div>
    </section>
  )
}

export default function Library() {
  const queryClient = useQueryClient()
  const { user } = useAuthStore()
  const isScale = user?.subscription_tier === 'scale'
  const [toRemove, setToRemove] = useState<RagLibraryDocument | null>(null)
  // A server with the built-in EU AI Act index answers before anything is uploaded
  const health = useQuery({ queryKey: ['rag-health'], queryFn: ragApi.health, staleTime: 300_000 })
  const hasSharedIndex = health.data?.shared_index === true

  const remove = useMutation({
    mutationFn: (doc: RagLibraryDocument) => ragApi.deleteDocument(doc.id),
    onSuccess: (_result, doc) => {
      notify.success(`Removed ${doc.original_filename}`)
      setToRemove(null)
      queryClient.invalidateQueries({ queryKey: ['rag-documents'] })
    },
  })

  const closeRemove = () => {
    setToRemove(null)
    if (remove.isError) remove.reset()
  }

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Regulation library"
        subtitle={
          hasSharedIndex
            ? 'Your own PDFs for “Ask the regulation”, searched alongside the EU AI Act. Your library is private to your account.'
            : 'The PDFs that “Ask the regulation” answers from. Your library is private to your account.'
        }
        actions={
          <Link to="/rag-chat" className="btn-secondary">
            <MessageCircleQuestion className="h-4 w-4" aria-hidden="true" />
            Ask the regulation
          </Link>
        }
      />

      <UploadForm />

      <section aria-labelledby="library-files-title" className="mt-10">
        <h2 id="library-files-title" className="section-title mb-2">
          In your library
        </h2>
        <DocumentList onRemove={setToRemove} hasSharedIndex={hasSharedIndex} />
      </section>

      <section aria-labelledby="library-log-title" className="mt-10">
        <h2 id="library-log-title" className="section-title">
          Question log
        </h2>
        <p className="meta mb-2 mt-0.5">Questions are logged as a SHA-256 hash, not the text.</p>
        <QuestionLog canClearCache={isScale} />
      </section>

      {isScale && <Maintenance />}

      {toRemove && (
        <Dialog
          title="Remove this file?"
          description={
            <>
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{toRemove.original_filename}</span> leaves
              your library and answers stop citing it. The search index is rebuilt without it.
            </>
          }
          onClose={closeRemove}
        >
          {remove.isError && (
            <p role="alert" className="field-error">
              {apiErrorMessage(remove.error, 'The file couldn’t be removed. Try again.')}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={closeRemove} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => remove.mutate(toRemove)}
              disabled={remove.isPending}
              className="btn-danger"
            >
              {remove.isPending ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
