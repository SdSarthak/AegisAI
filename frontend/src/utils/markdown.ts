import { marked } from 'marked'
import DOMPurify from 'dompurify'

/*
 * Typography for a rendered compliance document. There is no typography
 * plugin, so the rules live here. Headings in ink, links in brand, code on
 * surface-2. Used by the editor preview and the shared-document page.
 */
export const DOCUMENT_PREVIEW_CLASSES = [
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

/** Markdown to HTML with every script, handler and unsafe URL removed. */
export function renderSafeMarkdown(content: string): string {
  return DOMPurify.sanitize(marked.parse(content, { async: false }) as string)
}
