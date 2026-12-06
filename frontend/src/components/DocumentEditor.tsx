import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Save, X } from 'lucide-react'
import CodeMirror, { EditorView } from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import api from '../services/api'

interface DocumentEditorProps {
  documentId: number
  initialContent: string
  onSave?: (content: string) => void
  onClose?: () => void
  /** Heading in the toolbar, such as the document type */
  title?: string
  /** Muted line under the heading, such as the AI system */
  subtitle?: string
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

/*
 * Markdown preview typography. There is no typography plugin, so the rules
 * live here. Headings in ink, links in brand, code on surface-2.
 */
const PREVIEW_CLASSES = [
  'mx-auto max-w-[72ch] break-words text-[0.9375rem] leading-7 text-ink',
  '[&>*:first-child]:mt-0',
  '[&_h1]:mb-4 [&_h1]:mt-10 [&_h1]:font-display [&_h1]:text-[1.5rem] [&_h1]:font-semibold [&_h1]:leading-tight [&_h1]:text-ink [&_h1]:[font-stretch:115%]',
  '[&_h2]:mb-3 [&_h2]:mt-9 [&_h2]:border-b [&_h2]:border-line [&_h2]:pb-2 [&_h2]:font-display [&_h2]:text-[1.1875rem] [&_h2]:font-semibold [&_h2]:leading-snug [&_h2]:text-ink [&_h2]:[font-stretch:115%]',
  '[&_h3]:mb-2 [&_h3]:mt-7 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-ink',
  '[&_h4]:mb-2 [&_h4]:mt-6 [&_h4]:font-semibold [&_h4]:text-ink',
  '[&_h5]:mb-2 [&_h5]:mt-6 [&_h5]:font-semibold [&_h5]:text-ink',
  '[&_h6]:mb-2 [&_h6]:mt-6 [&_h6]:font-semibold [&_h6]:text-muted',
  '[&_p]:my-3',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li]:my-1 [&_li]:pl-1 [&_li::marker]:text-muted [&_li>ol]:my-1 [&_li>ul]:my-1',
  '[&_a]:font-medium [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-[3px] [&_a:hover]:text-brand-hover',
  '[&_strong]:font-semibold [&_strong]:text-ink',
  '[&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.8125rem]',
  '[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-line [&_pre]:bg-surface-2 [&_pre]:p-4 [&_pre]:text-[0.8125rem] [&_pre]:leading-6',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-4 [&_blockquote]:text-muted',
  '[&_hr]:my-8 [&_hr]:border-line',
  '[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm',
  '[&_th]:border-b [&_th]:border-line-strong [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border-b [&_td]:border-line [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
  '[&_img]:max-w-full',
].join(' ')

export default function DocumentEditor({
  documentId,
  initialContent,
  onSave,
  onClose,
  title,
  subtitle,
}: DocumentEditorProps) {
  const [content, setContent] = useState(initialContent)
  const [showPreview, setShowPreview] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previewHtml = useMemo(
    () => DOMPurify.sanitize(marked.parse(content, { async: false }) as string),
    [content]
  )

  const handleSave = useCallback(async () => {
    setIsSaving(true)
    setSaveError(null)
    try {
      await api.put(`/documents/${documentId}`, { content })
      onSave?.(content)
    } catch (error) {
      console.error('Save failed:', error)
      setSaveError(
        error instanceof Error ? error.message : 'Failed to save changes'
      )
    }
    setIsSaving(false)
  }, [content, documentId, onSave])

  // Auto-save after 2 seconds
  useEffect(() => {
    if (content === initialContent) return

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)

    saveTimeoutRef.current = setTimeout(async () => {
      await handleSave()
    }, 2000)

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    }
  }, [content, handleSave, initialContent])

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        {title && (
          <div className="min-w-0 flex-1 basis-48">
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
        <div className="ml-auto flex items-center gap-2">
          {saveError ? (
            <span role="alert" className="text-[0.8125rem] text-danger">
              {saveError}
            </span>
          ) : (
            isSaving && <span className="meta">Saving…</span>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="btn-primary btn-sm"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            Save
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close editor"
              title="Close"
              className="btn-icon"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Editor / Preview area */}
      <div className="min-h-0 flex-1 overflow-auto">
        {showPreview ? (
          <div className="px-5 py-8 sm:px-10">
            {content.trim() ? (
              <div className={PREVIEW_CLASSES} dangerouslySetInnerHTML={{ __html: previewHtml }} />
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
              onChange={(value) => setContent(value)}
              className="h-full"
            />
          </div>
        )}
      </div>
    </div>
  )
}
