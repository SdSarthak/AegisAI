import { type Tone } from './risk'
import { parseServerDate } from './date'

export interface DocType {
  value: string
  label: string
  /** The AI Act article the document answers */
  article: string
  /** The backend has a template for it, so it can be generated */
  canGenerate: boolean
}

export const DOC_TYPES: DocType[] = [
  { value: 'technical_documentation', label: 'Technical documentation', article: 'Art. 11 and Annex IV', canGenerate: true },
  { value: 'risk_assessment', label: 'Risk assessment report', article: 'Art. 9', canGenerate: true },
  { value: 'data_governance', label: 'Data governance policy', article: 'Art. 10', canGenerate: true },
  { value: 'human_oversight_plan', label: 'Human oversight plan', article: 'Art. 14', canGenerate: true },
  { value: 'transparency_notice', label: 'Transparency notice', article: 'Art. 50', canGenerate: true },
  { value: 'conformity_declaration', label: 'Declaration of conformity', article: 'Art. 47', canGenerate: true },
  { value: 'incident_report', label: 'Incident report', article: 'Art. 73', canGenerate: false },
]

export const DOC_STATUSES: { value: string; label: string; tone: Tone }[] = [
  { value: 'draft', label: 'Draft', tone: 'warn' },
  { value: 'generated', label: 'Generated', tone: 'warn' },
  { value: 'reviewed', label: 'Reviewed', tone: 'brand' },
  { value: 'approved', label: 'Approved', tone: 'ok' },
  { value: 'archived', label: 'Archived', tone: 'neutral' },
]

/**
 * The review moves each status allows, as the backend's
 * ALLOWED_STATUS_TRANSITIONS has them, with the button text for each.
 */
const STATUS_MOVES: Record<string, { to: string; label: string }[]> = {
  draft: [
    { to: 'reviewed', label: 'Mark reviewed' },
    { to: 'archived', label: 'Archive' },
  ],
  generated: [
    { to: 'reviewed', label: 'Mark reviewed' },
    { to: 'archived', label: 'Archive' },
  ],
  reviewed: [
    { to: 'approved', label: 'Approve' },
    { to: 'draft', label: 'Back to draft' },
    { to: 'archived', label: 'Archive' },
  ],
  approved: [
    { to: 'draft', label: 'Back to draft' },
    { to: 'archived', label: 'Archive' },
  ],
  archived: [{ to: 'draft', label: 'Restore to draft' }],
}

export function statusMoves(status: string): { to: string; label: string }[] {
  return STATUS_MOVES[status] ?? []
}

export function humanize(value: string): string {
  const words = value.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function docType(value: string): { label: string; article: string | null } {
  const match = DOC_TYPES.find((type) => type.value === value)
  return match ? { label: match.label, article: match.article } : { label: humanize(value), article: null }
}

export function docStatus(value: string): { label: string; tone: Tone } {
  return DOC_STATUSES.find((status) => status.value === value) ?? { label: humanize(value), tone: 'neutral' }
}

export function formatDate(value: string): string {
  const date = parseServerDate(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
