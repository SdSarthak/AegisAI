import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'react-hot-toast'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import clsx from 'clsx'
import {
  AlertTriangle,
  Copy,
  Download,
  Library,
  MessageCircleQuestion,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react'

import { useRagStream } from '../hooks/useRagStream'
import { ragApi } from '../services/api'
import { Empty, ErrorState, PageHeader, Spinner } from '../components/ui'

/** The API's "nothing ingested" errors name an endpoint; people need the library page instead. */
const EMPTY_LIBRARY_ERROR = /no documents|ingest/i

/** Thumbs up or down on one answer. The vote is stored against the answer's id. */
function AnswerFeedback({ answerId }: { answerId: string }) {
  const [vote, setVote] = useState<'up' | 'down' | null>(null)
  const send = useMutation({
    mutationFn: (choice: 'up' | 'down') => ragApi.feedback({ answer_id: answerId, vote: choice }),
    onSuccess: (_data, choice) => setVote(choice),
    onError: () => toast.error("Your vote couldn't be saved"),
  })

  if (vote) {
    return (
      <p role="status" className="meta">
        Thanks. {vote === 'down' ? 'Answers like this one are flagged for review.' : 'Noted.'}
      </p>
    )
  }

  return (
    <div role="group" aria-label="Was this answer useful?" className="flex items-center gap-0.5">
      <span className="meta mr-1">Useful?</span>
      <button
        type="button"
        onClick={() => send.mutate('up')}
        disabled={send.isPending}
        aria-label="Yes, this answer was useful"
        title="Useful"
        className="btn-icon h-8 w-8"
      >
        <ThumbsUp className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => send.mutate('down')}
        disabled={send.isPending}
        aria-label="No, this answer wasn't useful"
        title="Not useful"
        className="btn-icon h-8 w-8"
      >
        <ThumbsDown className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

const SUGGESTED_QUESTIONS = [
  'Does my system qualify as high-risk?',
  'Which documents are needed for compliance?',
  'What does human oversight require?',
]

/** Answers that take at least this long show their timing in the warning colour. */
const SLOW_ANSWER_SECONDS = 3

/**
 * Typography for sanitised markdown (the citation excerpts). The project has no
 * typography plugin, so the generated elements are styled directly.
 */
const MARKDOWN_CLASSES = [
  'space-y-2 break-words',
  '[&_h1]:font-semibold [&_h1]:text-ink [&_h2]:font-semibold [&_h2]:text-ink',
  '[&_h3]:font-semibold [&_h3]:text-ink [&_h4]:font-semibold [&_h4]:text-ink',
  '[&_strong]:font-semibold [&_strong]:text-ink',
  '[&_a]:font-medium [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-[3px]',
  '[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li+li]:mt-1',
  '[&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.9em] [&_code]:text-ink',
  '[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-surface-2 [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-3',
  '[&_hr]:border-line',
].join(' ')

function renderMarkdown(text: string) {
  const rawHtml = marked.parse(text) as string
  const cleanHtml = DOMPurify.sanitize(rawHtml)
  return { __html: cleanHtml }
}

export default function RagChat() {
  const [question, setQuestion] = useState('')
  const [submittedQuestion, setSubmittedQuestion] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)
  const [showConfirmClear, setShowConfirmClear] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const {
    status,
    tokens,
    citations,
    answerId,
    error: streamError,
    responseTime,
    ask,
    stop,
    reset,
  } = useRagStream()

  // Shared with the library page, so an upload there shows here without a reload
  const library = useQuery({ queryKey: ['rag-documents'], queryFn: ragApi.documents })
  // A server with the built-in EU AI Act index answers before anything is uploaded
  const health = useQuery({ queryKey: ['rag-health'], queryFn: ragApi.health, staleTime: 300_000 })
  const hasSharedIndex = health.data?.shared_index === true
  const libraryIsEmpty =
    library.isSuccess &&
    library.data.items.length === 0 &&
    (health.isSuccess || health.isError) &&
    !hasSharedIndex
  const libraryCount = library.data?.items.length ?? 0

  const isStreaming = status === 'streaming'
  const isAwaitingFirstToken = isStreaming && tokens.length === 0
  const hasAnswer = tokens.length > 0
  const hasConversation = Boolean(submittedQuestion) || hasAnswer || isStreaming || Boolean(streamError)

  // Citations arrive once per question; don't re-parse them on every streamed token.
  const excerptHtml = useMemo(
    () => citations.map((citation) => renderMarkdown(citation.excerpt)),
    [citations],
  )

  const askQuestion = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) {
      setValidationError('Type a question first.')
      inputRef.current?.focus()
      return
    }

    setValidationError(null)
    setSubmittedQuestion(trimmed)
    setQuestion('')
    ask(trimmed)
  }

  const handleAsk = (e: FormEvent) => {
    e.preventDefault()
    askQuestion(question)
  }

  const handleCopy = async () => {
    if (!hasAnswer) return

    try {
      await navigator.clipboard.writeText(tokens)
      toast.success('Answer copied')
    } catch {
      toast.error("Couldn't copy the answer")
    }
  }

  const handleExport = () => {
    if (!hasAnswer) return

    const exportText = [
      'AI Response',
      tokens,
      '',
      'Source citations',
      ...citations.map(
        (citation, index) =>
          `${index + 1}. ${citation.source}\n${citation.excerpt}`
      ),
    ].join('\n')

    const blob = new Blob([exportText], {
      type: 'text/plain;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'rag-answer.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

  const closeConfirm = useCallback(() => setShowConfirmClear(false), [])

  const handleClearChat = () => {
    reset()
    setQuestion('')
    setSubmittedQuestion('')
    setValidationError(null)
    setShowConfirmClear(false)
    toast.success('Conversation cleared')
    // The trigger button disappears with the conversation, so hand focus to the composer.
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const handleCopyCitation = async (excerpt: string) => {
    try {
      await navigator.clipboard.writeText(excerpt)
      toast.success('Excerpt copied')
    } catch {
      toast.error("Couldn't copy the excerpt")
    }
  }

  const answerNote =
    status === 'cancelled' ? (
      <p className="meta">Stopped before the answer finished.</p>
    ) : responseTime !== null ? (
      <p className={clsx('meta tabular-nums', responseTime >= SLOW_ANSWER_SECONDS && 'text-warn')}>
        Answered in {responseTime.toFixed(2)}s
      </p>
    ) : null

  return (
    // The layout's <main> sits below a 3.5rem header with pt-7 and pb-16. Filling the
    // rest of the viewport and cancelling the bottom padding keeps the composer at the
    // bottom of the screen; once the conversation is taller, it sticks there.
    <div className="-mb-16 flex min-h-[calc(100dvh-5.25rem)] max-w-3xl flex-col">
      <PageHeader
        title="Ask the regulation"
        subtitle={
          hasSharedIndex
            ? 'Answers come from the EU AI Act and your library, with the source cited.'
            : 'Answers come from your library, with the source cited.'
        }
        actions={
          <>
            <Link to="/library" className="btn-secondary btn-sm">
              <Library className="h-4 w-4" aria-hidden="true" />
              Library
              {library.isSuccess && <span className="tabular-nums text-muted">{libraryCount}</span>}
            </Link>
            {hasConversation && (
              <button type="button" onClick={() => setShowConfirmClear(true)} className="btn-secondary btn-sm">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Clear chat
              </button>
            )}
          </>
        }
      />

      <div className="flex-1 pb-6">
        {!hasConversation && libraryIsEmpty ? (
          <Empty
            icon={Library}
            title="Add PDFs to your library first"
            message="Answers come only from files in your library, such as the AI Act or your own policies. Your library is empty."
            action={
              <Link to="/library" className="btn-primary">
                Go to the library
              </Link>
            }
          />
        ) : !hasConversation ? (
          <Empty
            icon={MessageCircleQuestion}
            title="Ask your first question"
            message="Ask about EU AI Act risk classification, compliance documentation, human oversight or other regulatory guidance."
            action={
              <>
                <p className="meta w-full">Suggested</p>
                {SUGGESTED_QUESTIONS.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => askQuestion(example)}
                    className="btn-secondary h-auto min-h-9 whitespace-normal py-1.5 text-left"
                  >
                    {example}
                  </button>
                ))}
              </>
            }
          />
        ) : (
          <div className="space-y-4">
            {submittedQuestion && (
              <div className="flex justify-end">
                <p className="max-w-[80%] whitespace-pre-wrap break-words rounded-xl bg-wash px-3.5 py-2 text-ink">
                  <span className="sr-only">You asked: </span>
                  {submittedQuestion}
                </p>
              </div>
            )}

            {isAwaitingFirstToken && (
              <div className="sheet px-4 py-4 sm:px-5">
                <Spinner label="Searching your library" />
                <div className="mt-4 space-y-2.5" aria-hidden="true">
                  <div className="skeleton h-3 w-11/12" />
                  <div className="skeleton h-3 w-full" />
                  <div className="skeleton h-3 w-9/12" />
                </div>
              </div>
            )}

            {!isStreaming && streamError && !hasAnswer && (
              EMPTY_LIBRARY_ERROR.test(streamError) && libraryCount > 0 ? (
                // Listed files whose stored copy or index the server lost, such as after a restart
                <ErrorState
                  title="Your files need adding again"
                  message={
                    <>
                      Your library lists {libraryCount} {libraryCount === 1 ? 'file' : 'files'}, but the server no
                      longer has a copy it can search.{' '}
                      <Link to="/library" className="link">
                        Remove them in your library and add them again
                      </Link>
                      , then ask again.
                    </>
                  }
                />
              ) : EMPTY_LIBRARY_ERROR.test(streamError) ? (
                <ErrorState
                  title="Your library is empty"
                  message={
                    <>
                      Answers come only from your own files.{' '}
                      <Link to="/library" className="link">
                        Add PDFs to your library
                      </Link>
                      , then ask again.
                    </>
                  }
                />
              ) : (
                <ErrorState title="Couldn't get an answer" message={streamError} />
              )
            )}

            {status === 'cancelled' && !hasAnswer && (
              <p className="meta">Stopped before an answer arrived.</p>
            )}

            {hasAnswer && (
              <article aria-label="Answer" aria-busy={isStreaming} className="sheet px-4 py-3.5 sm:px-5 sm:py-4">
                <div className="max-w-[70ch] whitespace-pre-wrap break-words leading-relaxed text-ink">
                  {tokens}
                  {isStreaming && (
                    <span
                      className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-ink/60 align-text-bottom motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  )}
                </div>

                {streamError && (
                  <div
                    role="alert"
                    className="mt-3 flex max-w-[70ch] items-start gap-2.5 rounded-md border border-warn/30 bg-warn/5 px-3 py-2.5 text-sm text-ink"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-warn" aria-hidden="true" />
                    <p>
                      <span className="font-medium">The answer was interrupted.</span> {streamError}
                    </p>
                  </div>
                )}

                {citations.length > 0 && (
                  <section aria-labelledby="rag-sources-title" className="mt-4 border-t border-line pt-3">
                    <h2 id="rag-sources-title" className="meta">
                      Sources
                    </h2>
                    <ul className="divide-y divide-line">
                      {citations.map((citation, index) => (
                        <li key={index} className="py-3 last:pb-0">
                          <div className="flex items-start justify-between gap-3">
                            <span className="badge min-w-0 whitespace-normal border border-line text-ink [overflow-wrap:anywhere]">
                              {citation.source || 'Unnamed source'}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyCitation(citation.excerpt)}
                              className="btn-icon -my-1.5 h-8 w-8 flex-none"
                              aria-label={`Copy excerpt from ${citation.source || 'this source'}`}
                              title="Copy excerpt"
                            >
                              <Copy className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                          <div
                            className={clsx('mt-2 max-w-[70ch] text-sm leading-relaxed text-muted', MARKDOWN_CLASSES)}
                            dangerouslySetInnerHTML={excerptHtml[index]}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {!isStreaming && (
                  <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3">
                    {answerNote}
                    {answerId && <AnswerFeedback key={answerId} answerId={answerId} />}
                    <div className="ml-auto flex items-center gap-1">
                      <button type="button" onClick={handleCopy} className="btn-ghost btn-sm">
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        Copy answer
                      </button>
                      <button type="button" onClick={handleExport} className="btn-ghost btn-sm">
                        <Download className="h-4 w-4" aria-hidden="true" />
                        Export
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 z-10 border-t border-line bg-canvas pb-4 pt-3">
        <form onSubmit={handleAsk}>
          <label htmlFor="rag-question" className="sr-only">
            Your question
          </label>
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              id="rag-question"
              value={question}
              onChange={(e) => {
                setQuestion(e.target.value)
                if (validationError) setValidationError(null)
              }}
              placeholder="Ask a compliance question"
              rows={1}
              disabled={isStreaming}
              aria-invalid={validationError ? true : undefined}
              aria-describedby={validationError ? 'rag-question-error' : undefined}
              className={clsx(
                'field max-h-40 min-h-9 min-w-0 flex-1 resize-none py-[0.4375rem] [field-sizing:content]',
                validationError && 'field-invalid',
              )}
            />
            {isStreaming ? (
              <button type="button" onClick={stop} className="btn-secondary flex-none">
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button type="submit" className="btn-primary flex-none">
                Ask
              </button>
            )}
          </div>
          {validationError && (
            <p id="rag-question-error" role="alert" className="field-error">
              {validationError}
            </p>
          )}
        </form>
      </div>

      {showConfirmClear && <ConfirmClearDialog onCancel={closeConfirm} onConfirm={handleClearChat} />}
    </div>
  )
}

function ConfirmClearDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return

      // Keep keyboard focus inside the dialog while it is open.
      const buttons = dialogRef.current.querySelectorAll<HTMLButtonElement>('button')
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      if (!dialogRef.current.contains(document.activeElement)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [onCancel])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={onCancel} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="clear-chat-title"
        aria-describedby="clear-chat-description"
        className="sheet relative w-full max-w-sm p-5"
      >
        <h2 id="clear-chat-title" className="section-title">
          Clear this conversation?
        </h2>
        <p id="clear-chat-description" className="mt-1.5 text-sm text-muted">
          The question, answer and sources on screen will be removed. You can't undo this.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className="btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className="btn-danger">
            Clear
          </button>
        </div>
      </div>
    </div>
  )
}
