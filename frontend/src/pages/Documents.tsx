import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  FilePlus2,
  FileText,
  GitCompare,
  Plus,
  Search,
  SearchX,
  Share2,
  Trash2,
} from 'lucide-react'
import clsx from 'clsx'
import { aiSystemsApi, documentsApi, shareTokenFromUrl } from '../services/api'
import DocumentEditor from '../components/DocumentEditor'
import CopyButton from '../components/CopyButton'
import NativeDialog from '../components/Dialog'
import { Badge, Empty, ErrorState, PageHeader, SkeletonRows, Spinner } from '../components/ui'
import { DOC_STATUSES, DOC_TYPES, docStatus, docType, formatDate } from '../utils/documents'
import { apiErrorMessage, blobErrorMessage } from '../utils/apiError'
import { downloadBlob, safeFilename } from '../utils/download'
import { notify } from '../utils/toast'

interface ComplianceDocument {
  id: number
  title: string
  document_type: string
  status: string
  content: string | null
  created_at: string
  ai_system_id: number | null
}

interface AISystem {
  id: number
  name: string
}

const GENERATABLE_TYPES = DOC_TYPES.filter((type) => type.canGenerate)

function downloadMarkdown(doc: ComplianceDocument) {
  // Download as a Markdown file
  const blob = new Blob([doc.content || ''], {
    type: 'text/markdown',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${doc.title}.md`
  a.click()
}

/**
 * PDF and share buttons for the editor's toolbar. Both work from the saved
 * text, so they save any typing still waiting for autosave first.
 */
function EditorActions({
  doc,
  flush,
  onShare,
}: {
  doc: ComplianceDocument
  flush: () => Promise<boolean>
  onShare: () => void
}) {
  const [busy, setBusy] = useState<'pdf' | 'share' | null>(null)

  const downloadPdf = async () => {
    setBusy('pdf')
    try {
      if (!(await flush())) {
        notify.error('Your latest changes couldn’t be saved, so the PDF wasn’t made. Try again.')
        return
      }
      downloadBlob(await documentsApi.pdf(doc.id), safeFilename(doc.title, 'pdf'))
    } catch (error) {
      notify.error(await blobErrorMessage(error, 'The PDF couldn’t be made. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  const share = async () => {
    setBusy('share')
    const saved = await flush()
    setBusy(null)
    if (saved) onShare()
    else notify.error('Your latest changes couldn’t be saved, so there’s no link yet. Try again.')
  }

  return (
    <>
      <button type="button" onClick={downloadPdf} disabled={busy !== null} className="btn-secondary btn-sm">
        <FileDown className="h-4 w-4" aria-hidden="true" />
        {busy === 'pdf' ? 'Making PDF…' : 'PDF'}
      </button>
      <button type="button" onClick={share} disabled={busy !== null} className="btn-secondary btn-sm">
        <Share2 className="h-4 w-4" aria-hidden="true" />
        Share
      </button>
    </>
  )
}

/** Makes a read-only link on open and shows it with a copy button. */
function ShareDialog({ doc, onClose }: { doc: ComplianceDocument; onClose: () => void }) {
  const fieldId = useId()
  const share = useMutation({ mutationFn: () => documentsApi.share(doc.id) })
  const { mutate } = share

  useEffect(() => {
    mutate()
  }, [mutate])

  const link = share.data ? `${window.location.origin}/shared/${shareTokenFromUrl(share.data.share_url)}` : ''

  return (
    <NativeDialog
      title="Share a read-only copy"
      description="Anyone with the link can read this document without signing in. They can’t change it."
      onClose={onClose}
    >
      <div className="mt-5">
        {share.isError ? (
          <p role="alert" className="field-error">
            {apiErrorMessage(share.error, 'The link couldn’t be made. Try again.')}
          </p>
        ) : !share.data ? (
          <Spinner label="Making a link" />
        ) : (
          <>
            <label htmlFor={fieldId} className="label">
              Link
            </label>
            <div className="flex gap-2">
              <input
                id={fieldId}
                readOnly
                value={link}
                onFocus={(e) => e.currentTarget.select()}
                className="field min-w-0 font-mono text-xs"
              />
              <CopyButton text={link} label="Copy" successMessage="Link copied" />
            </div>
            <p className="hint">
              It works for {share.data.expires_in_days} days. Make a new link to share it again after that.
            </p>
          </>
        )}
      </div>
      <div className="mt-6 flex justify-end">
        <button type="button" onClick={onClose} className="btn-secondary">
          Done
        </button>
      </div>
    </NativeDialog>
  )
}

/** A document written by hand, for types with no template (such as incident reports). */
function BlankDocumentForm({
  systems,
  onCreated,
  onCancel,
}: {
  systems: AISystem[]
  onCreated: (doc: ComplianceDocument) => void
  onCancel: () => void
}) {
  const id = useId()
  const [title, setTitle] = useState('')
  const [type, setType] = useState('incident_report')
  const [systemId, setSystemId] = useState('')
  const create = useMutation({
    mutationFn: () =>
      documentsApi.create({
        title: title.trim(),
        document_type: type,
        ai_system_id: systemId ? Number(systemId) : null,
        content: '',
      }),
    onSuccess: (doc) => onCreated(doc as ComplianceDocument),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (title.trim()) create.mutate()
      }}
      className="mt-5 space-y-4"
    >
      <div>
        <label htmlFor={`${id}-title`} className="label">
          Title
        </label>
        <input
          id={`${id}-title`}
          required
          autoFocus
          maxLength={255}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="field"
          placeholder="For example, Incident on 4 December"
        />
      </div>
      <div>
        <label htmlFor={`${id}-type`} className="label">
          Type
        </label>
        <select id={`${id}-type`} value={type} onChange={(e) => setType(e.target.value)} className="field">
          {DOC_TYPES.map((docTypeOption) => (
            <option key={docTypeOption.value} value={docTypeOption.value}>
              {docTypeOption.label} ({docTypeOption.article})
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-system`} className="label">
          AI system <span className="font-normal text-muted">(optional)</span>
        </label>
        <select id={`${id}-system`} value={systemId} onChange={(e) => setSystemId(e.target.value)} className="field">
          <option value="">Not about one system</option>
          {systems.map((system) => (
            <option key={system.id} value={system.id}>
              {system.name}
            </option>
          ))}
        </select>
      </div>
      {create.isError && (
        <p role="alert" className="field-error">
          {apiErrorMessage(create.error, 'The document couldn’t be created. Try again.')}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" onClick={onCancel} className="btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={!title.trim() || create.isPending} className="btn-primary">
          {create.isPending ? 'Creating…' : 'Create and open'}
        </button>
      </div>
    </form>
  )
}

/**
 * A modal sheet over a dimmed page. Focus moves into it on open and back on
 * close; Escape closes it unless closeOnEscape is false.
 */
function Dialog({
  label,
  labelledBy,
  onClose,
  closeOnEscape = true,
  className,
  children,
}: {
  label?: string
  labelledBy?: string
  onClose: () => void
  closeOnEscape?: boolean
  className?: string
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    panelRef.current?.focus()
    return () => previous?.focus()
  }, [])

  useEffect(() => {
    if (!closeOnEscape) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [closeOnEscape])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/40" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={clsx('sheet relative max-h-full w-full focus:outline-none', className)}
      >
        {children}
      </div>
    </div>
  )
}

function DocumentRow({
  doc,
  systemName,
  onOpen,
  onDelete,
}: {
  doc: ComplianceDocument
  systemName?: string
  onOpen: () => void
  onDelete: () => void
}) {
  const type = docType(doc.document_type)
  const status = docStatus(doc.status)
  const created = formatDate(doc.created_at)

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 border-t border-line py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <FileText className="mt-0.5 h-5 w-5 text-ink sm:mt-0" strokeWidth={1.75} aria-hidden="true" />

      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-ink">{type.label}</span>
          {type.article && <span className="meta">{type.article}</span>}
        </p>
        <div className="meta mt-0.5 flex flex-wrap items-center gap-x-1.5">
          <span className="text-wrap-safe">{systemName ?? doc.title}</span>
          {created && (
            <>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">Created {created}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
            ID {doc.id}
            <CopyButton
              text={String(doc.id)}
              label="Copy document ID"
              successMessage="Document ID copied"
              iconOnly
              className="-my-1 h-6 w-6"
            />
          </span>
        </div>
      </div>

      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 sm:col-start-auto">
        <div className="sm:w-24">
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
        <div className="ml-auto flex items-center gap-0.5 sm:ml-0">
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Open ${doc.title}`}
            className="btn-secondary btn-sm mr-1.5"
          >
            Open
          </button>
          <button
            type="button"
            onClick={() => downloadMarkdown(doc)}
            title="Download as Markdown"
            aria-label={`Download ${doc.title} as Markdown`}
            className="btn-icon"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </button>
          <Link
            to={`/documents/${doc.id}/diff`}
            state={{ title: doc.title }}
            title="Compare versions"
            aria-label={`Compare versions of ${doc.title}`}
            className="btn-icon"
          >
            <GitCompare className="h-4 w-4" aria-hidden="true" />
          </Link>
          {doc.content ? (
            <CopyButton text={doc.content} label="Copy text" successMessage="Document copied" iconOnly />
          ) : (
            <span aria-hidden="true" className="h-9 w-9" />
          )}
          <button
            type="button"
            onClick={onDelete}
            title="Delete"
            aria-label={`Delete ${doc.title}`}
            className="btn-icon"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  )
}

export default function Documents() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // /documents/:id opens that document in the editor, so it can be linked to
  const { id: routeId } = useParams()
  const [showModal, setShowModal] = useState(false)
  const [showBlank, setShowBlank] = useState(false)
  const [selectedSystem, setSelectedSystem] = useState<number | null>(null)
  const [selectedType, setSelectedType] = useState('technical_documentation')
  const [searchQuery, setSearchQuery] = useState('')
  const [filterType, setFilterType] = useState('all')
  const [filterStatus, setFilterStatus] = useState('all')
  const [documentToDelete, setDocumentToDelete] = useState<ComplianceDocument | null>(null)
  const [documentToShare, setDocumentToShare] = useState<ComplianceDocument | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const limit = 10

  const openDocument = useQuery({
    queryKey: ['document', routeId],
    queryFn: () => documentsApi.get(Number(routeId)) as Promise<ComplianceDocument>,
    enabled: Boolean(routeId),
    // Always read the stored text: a cached copy can be older than the last save
    refetchOnMount: 'always',
  })
  const editingDoc = routeId ? openDocument.data ?? null : null

  // The types the backend can draft, with its own descriptions
  const templates = useQuery({
    queryKey: ['document-templates'],
    queryFn: documentsApi.templates,
    staleTime: Infinity,
  })
  const generateChoices = templates.data?.length
    ? templates.data.map((template) => ({
        value: template.type,
        label: template.name,
        description: template.description,
        article: docType(template.type).article,
      }))
    : GENERATABLE_TYPES.map((type) => ({ ...type, description: '' }))

  const {
    data: documentsData,
    isLoading: documentsLoading,
    isError: documentsError,
    error: documentsErrorDetail,
    refetch: refetchDocuments,
  } = useQuery({
    queryKey: ['documents', currentPage],
    queryFn: () => documentsApi.list({ skip: (currentPage - 1) * limit, limit }),
  })
  const documents = (documentsData ?? []) as ComplianceDocument[]
  const filteredDocuments = documents.filter((doc: ComplianceDocument) => {
    const matchesSearch =
      doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (doc.content || '').toLowerCase().includes(searchQuery.toLowerCase())

    const matchesType = filterType === 'all' || doc.document_type === filterType
    const matchesStatus = filterStatus === 'all' || doc.status === filterStatus

    return matchesSearch && matchesType && matchesStatus
  })

  const {
    data: systemsData,
    isLoading: systemsLoading,
    isError: systemsError,
    error: systemsErrorDetail,
    refetch: refetchSystems,
  } = useQuery({
    queryKey: ['ai-systems'],
    queryFn: () => aiSystemsApi.list(),
  })
  const systems = (systemsData ?? []) as AISystem[]
  const isLoading = documentsLoading || systemsLoading
  const hasError = documentsError || systemsError
  const errorMessage =
    (documentsErrorDetail instanceof Error && documentsErrorDetail.message) ||
    (systemsErrorDetail instanceof Error && systemsErrorDetail.message) ||
    'Check your connection, then try again.'

  const generateMutation = useMutation({
    mutationFn: documentsApi.generate,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      setShowModal(false)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: documentsApi.delete,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents'] })
      setDocumentToDelete(null)
    },
  })

  const systemName = (id: number | null) => systems.find((system) => system.id === id)?.name

  const openGenerate = () => {
    generateMutation.reset()
    setShowModal(true)
  }

  const askToDelete = (doc: ComplianceDocument) => {
    deleteMutation.reset()
    setDocumentToDelete(doc)
  }

  const closeEditor = () => {
    setSaveError(null)
    navigate('/documents')
  }

  const clearFilters = () => {
    setSearchQuery('')
    setFilterType('all')
    setFilterStatus('all')
  }

  const handleGenerate = () => {
    if (!selectedSystem) return
    generateMutation.mutate({
      document_type: selectedType,
      ai_system_id: selectedSystem,
    })
  }

  // The editor has already saved by the time it calls this; refresh what shows the text
  const handleSaveDocument = (content: string) => {
    setSaveError(null)
    if (editingDoc) {
      queryClient.setQueryData(['document', routeId], { ...editingDoc, content })
    }
    queryClient.invalidateQueries({ queryKey: ['documents'] })
  }

  const generateButton = (
    <button type="button" onClick={openGenerate} disabled={systems.length === 0} className="btn-primary">
      <Plus className="h-4 w-4" aria-hidden="true" />
      Generate document
    </button>
  )

  const blankButton = (
    <button type="button" onClick={() => setShowBlank(true)} className="btn-secondary">
      <FilePlus2 className="h-4 w-4" aria-hidden="true" />
      Blank document
    </button>
  )

  const showFilters = isLoading || hasError || documents.length > 0
  const showPagination = currentPage > 1 || documents.length >= limit

  return (
    <div>
      <PageHeader
        title="Documents"
        subtitle="AegisAI drafts these from your assessments. Review each one, then export it."
        actions={
          <>
            {blankButton}
            {generateButton}
          </>
        }
      />

      {routeId && openDocument.isLoading && (
        <div className="mb-4">
          <Spinner label="Opening the document" />
        </div>
      )}
      {routeId && openDocument.isError && (
        <div className="mb-5 space-y-2">
          <ErrorState
            title="That document couldn’t be opened"
            message={apiErrorMessage(openDocument.error, 'It may have been deleted.')}
            onRetry={() => openDocument.refetch()}
          />
          <Link to="/documents" className="link text-sm">
            Back to all documents
          </Link>
        </div>
      )}

      {!isLoading && !hasError && systems.length === 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
          <p className="text-sm text-ink">You need to add an AI system before you can generate documents.</p>
          <Link to="/ai-systems" className="btn-secondary btn-sm">
            Go to AI systems
          </Link>
        </div>
      )}

      {showFilters && (
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Search by title or text"
              aria-label="Search documents"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="field pl-9"
            />
          </div>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            aria-label="Filter by type"
            className="field sm:w-56"
          >
            <option value="all">All types</option>
            {DOC_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter by status"
            className="field sm:w-44"
          >
            <option value="all">All statuses</option>
            {DOC_STATUSES.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {isLoading ? (
        <>
          <span role="status" className="sr-only">
            Loading documents
          </span>
          <SkeletonRows rows={4} />
        </>
      ) : hasError ? (
        <ErrorState
          title="Unable to load documents"
          message={errorMessage}
          onRetry={() => {
            refetchDocuments()
            refetchSystems()
          }}
        />
      ) : documents.length === 0 ? (
        <Empty
          icon={FileText}
          title="No documents yet"
          message="Generate your first document from one of your AI systems."
          action={generateButton}
        />
      ) : filteredDocuments.length === 0 ? (
        <Empty
          icon={SearchX}
          title="No matching documents"
          message="Try another search, or clear the filters."
          action={
            <button type="button" onClick={clearFilters} className="btn-secondary btn-sm">
              Clear filters
            </button>
          }
        />
      ) : (
        <ul aria-label="Documents" className="border-b border-line">
          {filteredDocuments.map((doc: ComplianceDocument) => (
            <DocumentRow
              key={doc.id}
              doc={doc}
              systemName={systemName(doc.ai_system_id)}
              onOpen={() => navigate(`/documents/${doc.id}`)}
              onDelete={() => askToDelete(doc)}
            />
          ))}
        </ul>
      )}

      {/* Pagination */}
      {showPagination && (
        <nav aria-label="Pages" className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
            disabled={currentPage === 1}
            className="btn-secondary btn-sm"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Previous
          </button>

          <span className="meta">Page {currentPage}</span>

          <button
            type="button"
            onClick={() => setCurrentPage((prev) => prev + 1)}
            disabled={documents.length < limit}
            className="btn-secondary btn-sm"
          >
            Next
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      )}

      {/* Delete confirmation */}
      {documentToDelete && (
        <Dialog labelledBy="delete-document-title" onClose={() => setDocumentToDelete(null)} className="max-w-md">
          <div className="px-5 pb-5 pt-5 sm:px-6 sm:pt-6">
            <h2 id="delete-document-title" className="display text-[1.1875rem] leading-tight">
              Delete this document?
            </h2>
            <p className="mt-2 break-words text-muted">
              “{documentToDelete.title}” will be deleted. This can’t be undone.
            </p>
            {deleteMutation.isError && (
              <p role="alert" className="field-error">
                Couldn’t delete the document. Try again.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-4 sm:px-6">
            <button type="button" onClick={() => setDocumentToDelete(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => deleteMutation.mutate(documentToDelete.id)}
              disabled={deleteMutation.isPending}
              className="btn-danger"
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </Dialog>
      )}

      {/* Generate */}
      {showModal && (
        <Dialog
          labelledBy="generate-document-title"
          onClose={() => setShowModal(false)}
          className="max-w-xl overflow-y-auto"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault()
              handleGenerate()
            }}
          >
            <div className="px-5 pt-5 sm:px-6 sm:pt-6">
              <h2 id="generate-document-title" className="display text-[1.1875rem] leading-tight">
                Generate document
              </h2>
              <p className="mt-1 text-sm text-muted">
                AegisAI drafts it from the system’s details and its latest assessment. You can edit it afterwards.
              </p>
            </div>

            <div className="space-y-5 px-5 py-5 sm:px-6">
              <div>
                <label htmlFor="generate-system" className="label">
                  AI system
                </label>
                <select
                  id="generate-system"
                  value={selectedSystem ?? ''}
                  onChange={(e) => setSelectedSystem(e.target.value ? Number(e.target.value) : null)}
                  className="field"
                >
                  <option value="">Choose a system</option>
                  {systems.map((system: AISystem) => (
                    <option key={system.id} value={system.id}>
                      {system.name}
                    </option>
                  ))}
                </select>
              </div>

              <fieldset>
                <legend className="label">Document type</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {generateChoices.map((type) => (
                    <label key={type.value} className="choice items-start py-2.5">
                      <input
                        type="radio"
                        name="document_type"
                        value={type.value}
                        checked={selectedType === type.value}
                        onChange={() => setSelectedType(type.value)}
                        className="mt-1 h-4 w-4 flex-none accent-brand"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium leading-snug text-ink">{type.label}</span>
                        {type.article && <span className="meta block">{type.article}</span>}
                        {type.description && (
                          <span className="meta mt-1 block leading-snug">{type.description}</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
                <p className="hint">
                  Incident reports have no template. Write one with{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setShowModal(false)
                      setShowBlank(true)
                    }}
                    className="link"
                  >
                    a blank document
                  </button>
                  .
                </p>
              </fieldset>

              {generateMutation.isError && (
                <p role="alert" className="field-error">
                  Couldn’t generate the document. Try again in a moment.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-line px-5 py-4 sm:px-6">
              <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!selectedSystem || generateMutation.isPending}
                className="btn-primary"
              >
                {generateMutation.isPending ? 'Generating…' : 'Generate'}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Save error from the editor */}
      {saveError && (
        <div
          role="alert"
          className="fixed right-4 top-4 z-[60] flex max-w-sm items-start gap-2.5 rounded-lg border border-danger/40 bg-surface px-4 py-3 text-sm text-ink"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-danger" aria-hidden="true" />
          <span className="min-w-0 break-words">{saveError}</span>
        </div>
      )}

      {/* Editor */}
      {editingDoc && (
        <Dialog
          label={`Edit ${editingDoc.title}`}
          onClose={closeEditor}
          closeOnEscape={false}
          className="flex h-[90vh] max-w-6xl flex-col overflow-hidden"
        >
          <DocumentEditor
            key={editingDoc.id}
            documentId={editingDoc.id}
            initialContent={editingDoc.content || ''}
            onSave={handleSaveDocument}
            onClose={closeEditor}
            title={docType(editingDoc.document_type).label}
            subtitle={systemName(editingDoc.ai_system_id) ?? editingDoc.title}
            actions={(flush) => (
              <EditorActions doc={editingDoc} flush={flush} onShare={() => setDocumentToShare(editingDoc)} />
            )}
          />
        </Dialog>
      )}

      {documentToShare && <ShareDialog doc={documentToShare} onClose={() => setDocumentToShare(null)} />}

      {showBlank && (
        <NativeDialog
          title="Blank document"
          description="Start from an empty page. You write it in the editor, with the same autosave and versions."
          onClose={() => setShowBlank(false)}
        >
          <BlankDocumentForm
            systems={systems}
            onCancel={() => setShowBlank(false)}
            onCreated={(doc) => {
              setShowBlank(false)
              queryClient.invalidateQueries({ queryKey: ['documents'] })
              queryClient.setQueryData(['document', String(doc.id)], doc)
              navigate(`/documents/${doc.id}`)
            }}
          />
        </NativeDialog>
      )}
    </div>
  )
}
