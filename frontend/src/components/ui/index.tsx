/**
 * Shared building blocks for every screen. Read this file before restyling a
 * page: use these instead of re-creating badges, headers or bars inline.
 *
 * Visual rules
 * - Colour means a risk tier or a status. Everything else is ink on canvas.
 * - Separate content with rules (.rule-row, border-t border-line), not with a
 *   card per section. Use .sheet only for one raised container (a form, a
 *   result, a preview).
 * - No coloured icon tiles, gradients, glass or emoji.
 * - Write plain words first, then the article they come from.
 */
import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Loader2, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { riskMeta, statusMeta, TONE_FILL, TONE_TEXT, type Tone } from '../../utils/risk'

/* ------------------------------------------------------------------ Logo */

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'grid flex-none place-items-center rounded-full border-[1.5px] border-current font-sans font-medium leading-none',
        className ?? 'h-7 w-7 text-[0.9375rem]',
      )}
    >
      §
    </span>
  )
}

export function Logo({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-2.5', className)}>
      <LogoMark className={markClassName} />
      <span className="display text-[1.0625rem] text-current">AegisAI</span>
    </span>
  )
}

/* ------------------------------------------------------------ Page header */

export interface Crumb {
  label: string
  to?: string
}

export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
  crumbs,
}: {
  title: ReactNode
  subtitle?: ReactNode
  /** Small line above the title, such as a greeting */
  eyebrow?: ReactNode
  actions?: ReactNode
  crumbs?: Crumb[]
}) {
  return (
    <header className="mb-6">
      {crumbs && crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="meta mb-2">
          {crumbs.map((c, i) => (
            <span key={`${c.label}-${i}`}>
              {i > 0 && <span className="px-1.5">/</span>}
              {c.to ? (
                <Link to={c.to} className="underline underline-offset-[3px] hover:text-ink">
                  {c.label}
                </Link>
              ) : (
                <span className="text-ink">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      {/* Actions sit under the title on phones and beside it from sm. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          {eyebrow && <p className="mb-1 text-muted">{eyebrow}</p>}
          <h1 className="display text-[1.4375rem] leading-tight sm:text-[1.625rem]">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-[62ch] text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  )
}

/* ---------------------------------------------------------------- Badges */

// Written out in full so Tailwind keeps these classes in the build; a class
// name assembled at runtime (`tone-${tone}`) would be dropped.
const TONE_BADGE: Record<Tone, string> = {
  danger: 'tone-danger',
  warn: 'tone-warn',
  ok: 'tone-ok',
  brand: 'tone-brand',
  neutral: 'tone-neutral',
}

export function Badge({
  tone = 'neutral',
  solid = false,
  children,
  className,
}: {
  tone?: Tone
  solid?: boolean
  children: ReactNode
  className?: string
}) {
  const toneClass = solid && tone === 'danger' ? 'tone-solid-danger' : TONE_BADGE[tone]
  return <span className={clsx('badge', toneClass, className)}>{children}</span>
}

/** Risk tier badge. A null level renders "Not assessed". */
export function RiskBadge({ level, className }: { level: string | null | undefined; className?: string }) {
  const meta = riskMeta(level)
  if (!meta) {
    return (
      <Badge tone="neutral" className={className}>
        Not assessed
      </Badge>
    )
  }
  return (
    <Badge tone={meta.tone} solid={meta.solid} className={className}>
      {meta.label}
    </Badge>
  )
}

/** Dot plus label, for compliance status in tables and lists. */
export function StatusDot({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm">
      <span aria-hidden="true" className={clsx('h-[0.4375rem] w-[0.4375rem] flex-none rounded-full', TONE_FILL[tone])} />
      {children}
    </span>
  )
}

export function ComplianceStatus({ status }: { status: string | null | undefined }) {
  const meta = statusMeta(status)
  return <StatusDot tone={meta.tone}>{meta.label}</StatusDot>
}

/* -------------------------------------------------------- Segmented bar */

export interface Segment {
  value: number
  tone: Tone
  label?: string
}

/** Horizontal bar split into proportional segments. Give it an aria-label that says the numbers. */
export function SegmentBar({
  segments,
  label,
  className,
  height = 'h-2',
}: {
  segments: Segment[]
  label: string
  className?: string
  height?: string
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0)
  return (
    <div
      role="img"
      aria-label={label}
      className={clsx('flex w-full overflow-hidden rounded bg-line', height, className)}
    >
      {total > 0 &&
        segments
          .filter((s) => s.value > 0)
          .map((s, i) => (
            <span
              key={`${s.tone}-${i}`}
              className={clsx(TONE_FILL[s.tone], i > 0 && 'border-l-2 border-surface')}
              style={{ flexGrow: s.value, flexBasis: 0 }}
            />
          ))}
    </div>
  )
}

/** Single-value progress bar, 0 to max. */
export function ProgressBar({
  value,
  max,
  tone = 'brand',
  label,
  className,
}: {
  value: number
  max: number
  tone?: Tone
  label: string
  className?: string
}) {
  const safeMax = max > 0 ? max : 1
  return (
    <SegmentBar
      label={label}
      className={className}
      segments={[{ value: Math.min(value, safeMax), tone }, { value: Math.max(safeMax - value, 0), tone: 'neutral' }]}
      height="h-1.5"
    />
  )
}

/* ---------------------------------------------------------------- Metric */

/** A figure with a label. No icon tiles: the number is the point. */
export function Metric({
  label,
  value,
  note,
  to,
  tone,
}: {
  label: ReactNode
  value: ReactNode
  note?: ReactNode
  to?: string
  tone?: Tone
}) {
  const body = (
    <>
      <span className="meta block">{label}</span>
      <span
        className={clsx(
          'mt-0.5 block text-[1.375rem] font-semibold tabular-nums leading-tight',
          tone && tone !== 'neutral' ? TONE_TEXT[tone] : 'text-ink',
        )}
      >
        {value}
      </span>
      {note && <span className="meta mt-0.5 block">{note}</span>}
    </>
  )
  const cls = 'block rounded-lg border border-line bg-surface px-4 py-3 text-left'
  return to ? (
    <Link to={to} className={clsx(cls, 'transition-colors hover:border-line-strong')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  )
}

/* ----------------------------------------------------------------- Stamp */

export function Stamp({ text, tone = 'danger', className }: { text: string; tone?: Tone; className?: string }) {
  return (
    <span aria-hidden="true" className={clsx('stamp inline-block', TONE_TEXT[tone], className)}>
      {text}
    </span>
  )
}

/* ------------------------------------------------- Loading, empty, error */

export function Spinner({ label = 'Loading', className }: { label?: string; className?: string }) {
  return (
    <span role="status" className={clsx('inline-flex items-center gap-2 text-sm text-muted', className)}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {label}
    </span>
  )
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-t border-line py-3.5">
          <div className="skeleton h-4 w-1/3" />
          <div className="skeleton ml-auto h-4 w-20" />
        </div>
      ))}
    </div>
  )
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string
  message?: ReactNode
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3.5">
      <AlertTriangle className="mt-0.5 h-5 w-5 flex-none text-danger" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-ink">{title}</p>
        {message && <p className="meta mt-0.5">{message}</p>}
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary btn-sm">
          Try again
        </button>
      )}
    </div>
  )
}

export function Empty({
  icon: Icon,
  title,
  message,
  action,
}: {
  icon?: LucideIcon
  title: string
  message?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-1 border-t border-line py-8">
      {Icon && <Icon className="mb-2 h-6 w-6 text-muted" strokeWidth={1.75} aria-hidden="true" />}
      <p className="font-medium text-ink">{title}</p>
      {message && <p className="max-w-[56ch] text-muted">{message}</p>}
      {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
    </div>
  )
}
