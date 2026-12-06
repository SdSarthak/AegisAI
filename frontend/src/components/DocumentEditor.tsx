import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react'
import { Save, X } from 'lucide-react'
import CodeMirror, { EditorView } from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import api from '../services/api'
import { apiErrorMessage } from '../utils/apiError'
import { DOCUMENT_PREVIEW_CLASSES } from '../utils/markdown'
import { notify } from '../utils/toast'

interface DocumentEditorProps {
  documentId: number
  initialContent: string
  onSave?: (content: string) => void
  onClose?: () => void
  /** Heading in the toolbar, such as the document type */
  title?: string
  /** Muted line under the heading, such as the AI system */
  subtitle?: string
  /**
   * Extra toolbar buttons, shown before Save (export, share). Pass a function
   * to get `flush`: it saves any typing the server doesn't have yet and
   * resolves to false when that save fails.
   */
  actions?: ReactNode | ((flush: () => Promise<boolean>) => ReactNode)
  /** Show the text without letting it change, such as for an archived document */
  readOnly?: boolean
  /** A line under the toolbar, such as why the document is read-only */
  notice?: ReactNode
}

const token = (name: string, alpha = 1) => `rgb(var(--${name}) / ${alpha})`

/*
 * Editor colours come from the design tokens, so one theme follows light and
 * dark mode. Syntax colours are flattened to ink: colour is kept for status.
 */
const EDITOR_THEME = EditorView.theme({
  '&': { backgroundColor: token('surface'), color: token('ink'), fontSize: '0.875rem' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    lineHeight: '1.7',
  },
  '.cm-content': { caretColor: token('ink'), padding: '20px 0' },
  '.cm-line': { padding: '0 24px 0 12px' },
  '.cm-content span': { color: 'inherit' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: token('ink') },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: token('brand', 0.22) },
  '.cm-activeLine': { backgroundColor: token('surface-2', 0.55) },
  '.cm-gutters': {
    backgroundColor: token('surface'),
    color: token('muted'),
    border: 'none',
    borderRight: `1px solid ${token('line')}`,
  },
  '.cm-activeLineGutter': { backgroundColor: token('surface-2'), color: token('ink') },
  '.cm-foldPlaceholder': {
    backgroundColor: token('surface-2'),
    border: `1px solid ${token('line')}`,
    color: token('muted'),
  },
  '.cm-selectionMatch': { backgroundColor: token('brand', 0.12) },
  '.cm-searchMatch': { backgroundColor: token('warn', 0.2), outline: `1px solid ${token('warn', 0.45)}` },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: token('brand', 0.25) },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: token('brand', 0.18) },
  '.cm-panels': { backgroundColor: token('surface-2'), color: token('ink') },
  '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${token('line')}` },
  '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${token('line')}` },
  '.cm-textfield': {
    backgroundColor: token('surface'),
    border: `1px solid ${token('line-strong')}`,
    borderRadius: '4px',
    color: token('ink'),
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: token('surface'),
    border: `1px solid ${token('line-strong')}`,
    borderRadius: '4px',
    color: token('ink'),
  },
  '.cm-button:active': { backgroundImage: 'none', backgroundColor: token('surface-2') },
  '.cm-tooltip': {
    backgroundColor: token('surface'),
    border: `1px solid ${token('line')}`,
    color: token('ink'),
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: token('wash'), color: token('ink') },
})

const EDITOR_EXTENSIONS = [markdown(), EditorView.lineWrapping]

export default function DocumentEditor({
  documentId,
  initialContent,
  onSave,
  onClose,
  title,
  subtitle,
  actions,
  readOnly = false,
  notice,
}: DocumentEditorProps) {
  const [content, setContent] = useState(initialContent)
  const [showPreview, setShowPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The text the server has: what the editor opened with, then each save
  const savedRef = useRef(initialContent)
  // The latest typing and save callback, for the save when the editor closes
  const contentRef = useRef(content)
  const onSaveRef = useRef(onSave)
  useEffect(() => {
    contentRef.current = content
    onSaveRef.current = onSave
  }, [content, onSave])
  const previewHtml = useMemo(
    () => DOMPurify.sanitize(marked.parse(content, { async: false }) as string),
    [content]
  )

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    setIsSaving(true)
    setSaveError(null)
    try {
      await api.put(`/documents/${documentId}`, { content })
      savedRef.current = content
      onSave?.(content)
      return true
    } catch (error) {
      setSaveError(apiErrorMessage(error, 'Your changes couldn’t be saved. Try again.'))
      return false
    } finally {
      setIsSaving(false)
    }
  }, [content, documentId, onSave])

  /** Save now when there is typing the server doesn't have yet. */
  const flush = useCallback(
    () => (content === savedRef.current ? Promise.resolve(true) : handleSave()),
    [content, handleSave]
  )

  // Auto-save after 2 seconds
  useEffect(() => {
    if (content === savedRef.current) return

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)

    saveTimeoutRef.current = setTimeout(async () => {
      await handleSave()
    }, 2000)

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    }
  }, [content, handleSave])

  // Closing within the autosave delay would drop the last typing: save it on the way out
  useEffect(() => {
    return () => {
      const pending = contentRef.current
      if (pending === savedRef.current) return
      api
        .put(`/documents/${documentId}`, { content: pending })
        .then(() => onSaveRef.current?.(pending))
        .catch(() => notify.error('Your last changes couldn’t be saved. Open the document to check it.'))
    }
  }, [documentId])

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      {/* Toolbar */}
      <div className="relative flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        {title && (
          // Room on the right for the close button, which sits in the corner on phones
          <div className="min-w-0 flex-1 basis-48 pr-10 sm:pr-0">
            <h2 className="display truncate text-[1.0625rem] leading-snug">{title}</h2>
            {subtitle && <p className="meta truncate">{subtitle}</p>}
          </div>
        )}
        <div role="group" aria-label="View" className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowPreview(false)}
            aria-pressed={!showPreview}
            className="chip"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            aria-pressed={showPreview}
            className="chip"
          >
            Preview
          </button>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {saveError ? (
            <span role="alert" className="text-[0.8125rem] text-danger">
              {saveError}
            </span>
          ) : (
            isSaving && <span className="meta">Saving…</span>
          )}
          {typeof actions === 'function' ? actions(flush) : actions}
          {!readOnly && (
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={isSaving}
              className="btn-primary btn-sm"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              Save
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close editor"
              title="Close"
              className="btn-icon absolute right-2 top-2.5 sm:static"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className="border-b border-line bg-surface-2 px-4 py-2.5 text-sm text-ink sm:px-5">
          {notice}
        </div>
      )}

      {/* Editor / Preview area */}
      <div className="min-h-0 flex-1 overflow-auto">
        {showPreview ? (
          <div className="px-5 py-8 sm:px-10">
            {content.trim() ? (
              <div className={DOCUMENT_PREVIEW_CLASSES} dangerouslySetInnerHTML={{ __html: previewHtml }} />
            ) : (
              <p className="mx-auto max-w-[72ch] text-muted">Nothing to preview yet.</p>
            )}
          </div>
        ) : (
          <div className="h-full">
            <CodeMirror
              value={content}
              height="100%"
              theme={EDITOR_THEME}
              extensions={EDITOR_EXTENSIONS}
              editable={!readOnly}
              readOnly={readOnly}
              onChange={(value) => setContent(value)}
              className="h-full"
            />
          </div>
        )}
      </div>
    </div>
  )
}
