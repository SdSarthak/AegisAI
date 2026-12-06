import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { documentsApi } from '../services/api'
import ThemeToggle from '../components/ThemeToggle'
import { ErrorState, Logo, Spinner } from '../components/ui'
import { apiErrorMessage } from '../utils/apiError'
import { docType, formatDate } from '../utils/documents'
import { DOCUMENT_PREVIEW_CLASSES, renderSafeMarkdown } from '../utils/markdown'

/**
 * A document opened from a share link. Public: the signed token in the URL is
 * the permission, so this page works for people without an account.
 */
export default function SharedDocument() {
  const { token = '' } = useParams()
  const shared = useQuery({
    queryKey: ['shared-document', token],
    queryFn: () => documentsApi.getShared(token),
    retry: false,
  })

  const html = useMemo(() => renderSafeMarkdown(shared.data?.content ?? ''), [shared.data?.content])
  const doc = shared.data
  const type = doc ? docType(doc.document_type) : null

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="text-ink">
            <Logo markClassName="h-6 w-6 text-[0.8125rem] text-brand" />
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
        {shared.isLoading ? (
          <Spinner label="Opening the document" />
        ) : shared.isError ? (
          <ErrorState
            title="This link doesn’t open a document"
            message={`${apiErrorMessage(shared.error, 'The link may be mistyped')}. Ask whoever sent it for a new link.`}
          />
        ) : doc && type ? (
          <>
            <p className="meta">
              Shared from AegisAI · {type.label}
              {type.article && ` · ${type.article}`}
            </p>
            <h1 className="display mt-1 text-[1.4375rem] leading-tight sm:text-[1.625rem] [overflow-wrap:anywhere]">
              {doc.title}
            </h1>
            <p className="meta mt-1">
              Version {doc.version} · Updated {formatDate(doc.updated_at)}
            </p>

            <article className="sheet mt-6 px-5 py-8 sm:px-10">
              {doc.content?.trim() ? (
                <div className={DOCUMENT_PREVIEW_CLASSES} dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="text-muted">This document has no text yet.</p>
              )}
            </article>

            <p className="meta mt-4">A read-only copy. The link that opened it expires.</p>
          </>
        ) : null}
      </main>
    </div>
  )
}
