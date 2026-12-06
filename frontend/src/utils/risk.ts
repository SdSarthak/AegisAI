/**
 * One place for how risk tiers and compliance statuses are named, coloured
 * and explained. Pages must use these instead of their own colour maps.
 *
 * Dates follow the README: prohibitions apply since February 2025,
 * transparency duties since August 2026, high-risk duties from December 2027.
 */

export type RiskLevel = 'unacceptable' | 'high' | 'limited' | 'minimal'
export type Tone = 'danger' | 'warn' | 'ok' | 'brand' | 'neutral'

export interface RiskMeta {
  level: RiskLevel
  /** Short label for badges: "High risk" */
  label: string
  /** Stamp text on an assessment result */
  stamp: string
  tone: Tone
  /** Solid badge for prohibited systems, tinted for the rest */
  solid: boolean
  /** Legal basis, plain words then the reference */
  basis: string
  /** When the duties apply */
  when: string
  /** What the organisation has to do, in plain words */
  duties: string[]
}

export const RISK: Record<RiskLevel, RiskMeta> = {
  unacceptable: {
    level: 'unacceptable',
    label: 'Prohibited',
    stamp: 'Prohibited',
    tone: 'danger',
    solid: true,
    basis: 'Article 5, unacceptable risk',
    when: 'Banned since February 2025',
    duties: [
      'Stop using it in the EU',
      'Keep records of how it was built, used and assessed',
      'Get legal advice before you change or reuse it',
    ],
  },
  high: {
    level: 'high',
    label: 'High risk',
    stamp: 'High risk',
    tone: 'danger',
    solid: false,
    basis: 'Article 6 and Annex III',
    when: 'Due December 2027',
    duties: [
      'Set up a risk management process for the system’s whole life',
      'Check training data for quality and bias',
      'Write the technical documentation',
      'Turn on automatic event logging',
      'Name a person who can step in and override it',
      'Complete a conformity assessment',
      'Register it in the EU database',
    ],
  },
  limited: {
    level: 'limited',
    label: 'Limited risk',
    stamp: 'Limited risk',
    tone: 'warn',
    solid: false,
    basis: 'Article 50, transparency',
    when: 'In force since August 2026',
    duties: [
      'Tell people they are dealing with an AI, unless it is obvious',
      'Mark generated content as made by AI',
    ],
  },
  minimal: {
    level: 'minimal',
    label: 'Minimal risk',
    stamp: 'Minimal risk',
    tone: 'ok',
    solid: false,
    basis: 'No AI Act rules specific to this use',
    when: 'No deadline',
    duties: ['No new legal duties. Keep it on your list so you notice if its use changes.'],
  },
}

export const RISK_ORDER: RiskLevel[] = ['unacceptable', 'high', 'limited', 'minimal']

export function riskMeta(level: string | null | undefined): RiskMeta | null {
  if (!level) return null
  const key = level.toLowerCase() as RiskLevel
  return RISK[key] ?? null
}

export type ComplianceStatus =
  | 'not_started'
  | 'in_progress'
  | 'under_review'
  | 'compliant'
  | 'non_compliant'

export interface StatusMeta {
  label: string
  tone: Tone
}

export const STATUS: Record<ComplianceStatus, StatusMeta> = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'warn' },
  under_review: { label: 'In review', tone: 'warn' },
  compliant: { label: 'Ready', tone: 'ok' },
  non_compliant: { label: 'Action needed', tone: 'danger' },
}

export function statusMeta(status: string | null | undefined): StatusMeta {
  if (!status) return { label: 'Unknown', tone: 'neutral' }
  return STATUS[status as ComplianceStatus] ?? { label: status.replace(/_/g, ' '), tone: 'neutral' }
}

/** Tailwind class for a tone's text colour, for dots and inline text. */
export const TONE_TEXT: Record<Tone, string> = {
  danger: 'text-danger',
  warn: 'text-warn',
  ok: 'text-ok',
  brand: 'text-brand',
  neutral: 'text-muted',
}

/** Tailwind class for a tone's solid fill, for dots and bar segments. */
export const TONE_FILL: Record<Tone, string> = {
  danger: 'bg-danger',
  warn: 'bg-warn',
  ok: 'bg-ok',
  brand: 'bg-brand',
  neutral: 'bg-line-strong',
}

/** The high-risk deadline used for "months to go" on the overview. */
export const HIGH_RISK_DEADLINE = new Date('2027-12-02T00:00:00Z')

export function monthsUntil(date: Date, from: Date = new Date()): number {
  return (date.getFullYear() - from.getFullYear()) * 12 + (date.getMonth() - from.getMonth())
}
