import { Fragment, useState, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import {
  AlertCircle,
  AlertTriangle,
  CircleDashed,
  ClipboardCheck,
  FileEdit,
  FilePlus2,
  Plus,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { aiSystemsApi, analyticsApi, authApi, documentsApi } from '../services/api'
import { useAuthStore } from '../stores/authStore'
import RecentlyViewedSystems from '../components/RecentlyViewedSystems'
import { CustomiseDashboardDialog } from '../components/DashboardCustomise'
import { resolveSections, type DashboardSectionId } from '../utils/dashboardLayout'
import {
  ComplianceStatus,
  ErrorState,
  Metric,
  PageHeader,
  RiskBadge,
  SegmentBar,
  SkeletonRows,
} from '../components/ui'
import { HIGH_RISK_DEADLINE, monthsUntil, riskMeta, statusMeta, TONE_TEXT, type Tone } from '../utils/risk'
import { formatLastUpdated } from '../utils/date'

interface SystemRow {
  id: number
  name: string
  risk_level: string | null
  compliance_status: string
  use_case?: string | null
  sector?: string | null
}

interface DocumentRow {
  id: number
  document_type: string
  status: string
  ai_system_id: number | null
}

/** "December 2027", taken from the one deadline constant. */
const DEADLINE = HIGH_RISK_DEADLINE.toLocaleDateString('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

const MAX_STEPS = 5
const MAX_SYSTEMS = 6

/** Document statuses that still need a person to read them. */
const NEEDS_REVIEW = new Set(['draft', 'generated'])

const DOCUMENT_TYPE_WORDS: Record<string, string> = {
  technical_documentation: 'technical documentation',
  risk_assessment: 'risk assessment',
  conformity_declaration: 'declaration of conformity',
  data_governance: 'data governance policy',
  transparency_notice: 'transparency notice',
  human_oversight_plan: 'human oversight plan',
  incident_report: 'incident report',
}

/* ------------------------------------------------------------------ Copy */

function greeting(fullName: string | null | undefined): string {
  const hour = new Date().getHours()
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const firstName = fullName?.trim().split(/\s+/)[0]
  return firstName ? `${part}, ${firstName}` : part
}

function headline(ready: number, total: number): string {
  if (total === 1) {
    return ready === 1
      ? `Your AI system is ready for ${DEADLINE}`
      : `Your AI system is not ready for ${DEADLINE} yet`
  }
  if (ready === total) return `All ${total} systems are ready for ${DEADLINE}`
  return `${ready} of ${total} systems are ready for ${DEADLINE}`
}

function deadlineText(months: number): string {
  if (months > 1) return `${months} months to go.`
  if (months === 1) return '1 month to go.'
  if (months === 0) return 'The deadline is this month.'
  return 'The deadline has passed.'
}

function workText(notReady: number): string {
  if (notReady === 0) return 'Nothing needs work right now.'
  return notReady === 1 ? '1 system still needs work.' : `${notReady} systems still need work.`
}

function documentTypeWords(type: string): string {
  return DOCUMENT_TYPE_WORDS[type] ?? type.replace(/_/g, ' ')
}

/* -------------------------------------------------------------- Standing */

type Standing = 'ready' | 'progress' | 'decision'

/**
 * Where a system stands against the deadline. "Ready" wins, so a prohibited
 * system someone has marked compliant counts as decided.
 */
function standingOf(system: SystemRow): Standing {
  if (system.compliance_status === 'compliant') return 'ready'
  if (system.compliance_status === 'non_compliant' || riskMeta(system.risk_level)?.level === 'unacceptable') {
    return 'decision'
  }
  return 'progress'
}

/* ------------------------------------------------------------ Next steps */

interface NextStep {
  key: string
  icon: LucideIcon
  tone: Tone
  title: string
  detail: string
  action: string
  to: string
}

/** Every open task the data shows, most urgent first. Each system appears once, apart from its documents. */
function buildNextSteps(systems: SystemRow[], documents: DocumentRow[]): NextStep[] {
  const steps: NextStep[] = []
  const covered = new Set<number>()
  const byId = new Map(systems.map((s) => [s.id, s]))
  const level = (s: SystemRow) => riskMeta(s.risk_level)?.level

  // Prohibited practices are banned already, so they come first.
  for (const s of systems) {
    if (level(s) !== 'unacceptable' || standingOf(s) !== 'decision') continue
    covered.add(s.id)
    steps.push({
      key: `prohibited-${s.id}`,
      icon: AlertTriangle,
      tone: 'danger',
      title: `${s.name} may be prohibited`,
      detail: 'Decide whether to switch it off or change how it’s used',
      action: 'Open',
      to: '/ai-systems',
    })
  }

  // Systems marked as not compliant also need a decision.
  for (const s of systems) {
    if (covered.has(s.id) || s.compliance_status !== 'non_compliant') continue
    covered.add(s.id)
    steps.push({
      key: `action-${s.id}`,
      icon: AlertCircle,
      tone: 'danger',
      title: `${s.name} needs action`,
      detail: 'Marked as not compliant',
      action: 'Open',
      to: `/classification/${s.id}`,
    })
  }

  // Systems nobody has assessed yet.
  for (const s of systems) {
    if (covered.has(s.id) || level(s)) continue
    covered.add(s.id)
    steps.push({
      key: `assess-${s.id}`,
      icon: ClipboardCheck,
      tone: 'neutral',
      title: `Assess ${s.name}`,
      detail: 'Find out which risk tier it falls in',
      action: 'Start',
      to: `/classification/${s.id}`,
    })
  }

  // High-risk systems need technical documentation before the deadline.
  const documented = new Set<number>()
  for (const d of documents) {
    if (d.document_type === 'technical_documentation' && d.status !== 'archived' && d.ai_system_id != null) {
      documented.add(d.ai_system_id)
    }
  }
  for (const s of systems) {
    if (covered.has(s.id) || level(s) !== 'high' || standingOf(s) === 'ready' || documented.has(s.id)) continue
    covered.add(s.id)
    steps.push({
      key: `tech-doc-${s.id}`,
      icon: FilePlus2,
      tone: 'neutral',
      title: `Draft the technical documentation for ${s.name}`,
      detail: `High-risk systems need it by ${DEADLINE}`,
      action: 'Draft',
      to: '/documents',
    })
  }

  // Documents waiting for a person to read them.
  for (const d of documents) {
    if (!NEEDS_REVIEW.has(d.status)) continue
    const system = d.ai_system_id != null ? byId.get(d.ai_system_id) : undefined
    if (system) covered.add(system.id)
    const words = documentTypeWords(d.document_type)
    steps.push({
      key: `review-${d.id}`,
      icon: FileEdit,
      tone: 'warn',
      title: system ? `Review the ${words} for ${system.name}` : `Review the ${words}`,
      detail: d.status === 'draft' ? 'Still a draft' : 'Generated, not reviewed yet',
      action: 'Review',
      to: '/documents',
    })
  }

  // Work that was started but not finished.
  for (const s of systems) {
    if (covered.has(s.id)) continue
    if (s.compliance_status !== 'in_progress' && s.compliance_status !== 'under_review') continue
    covered.add(s.id)
    const tier = riskMeta(s.risk_level)?.label ?? 'Not assessed'
    steps.push({
      key: `finish-${s.id}`,
      icon: CircleDashed,
      tone: 'warn',
      title: `Finish ${s.name}`,
      detail: `${tier}, ${statusMeta(s.compliance_status).label.toLowerCase()}`,
      action: 'Continue',
      to: `/classification/${s.id}`,
    })
  }

  return steps
}

/* ---------------------------------------------------------------- Pieces */

function NextStepRow({ step, primary }: { step: NextStep; primary: boolean }) {
  const Icon = step.icon
  return (
    <li className="rule-row">
      <Icon
        aria-hidden="true"
        strokeWidth={1.75}
        className={clsx('h-5 w-5 flex-none', step.tone === 'neutral' ? 'text-ink' : TONE_TEXT[step.tone])}
      />
      <div className="min-w-0 flex-1 break-words">
        <p className="font-medium text-ink">{step.title}</p>
        <p className="meta">{step.detail}</p>
      </div>
      <Link
        to={step.to}
        aria-label={`${step.action}: ${step.title}`}
        className={clsx(primary ? 'btn-primary' : 'btn-secondary', 'btn-sm flex-none')}
      >
        {step.action}
      </Link>
    </li>
  )
}

function SystemListItem({ system }: { system: SystemRow }) {
  const context = [system.use_case, system.sector].filter(Boolean).join(' · ')
  return (
    <li className="flex items-center gap-3 border-t border-line py-3">
      <div className="min-w-0 flex-1 break-words">
        <Link
          to={`/classification/${system.id}`}
          className="font-medium text-ink underline-offset-[3px] hover:underline"
        >
          {system.name}
        </Link>
        {context && <p className="meta">{context}</p>}
      </div>
      <div className="flex flex-none flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        <span className="sm:w-28">
          <RiskBadge level={system.risk_level} />
        </span>
        <span className="sm:w-36">
          <ComplianceStatus status={system.compliance_status} />
        </span>
      </div>
    </li>
  )
}

function OverviewSkeleton({ eyebrow }: { eyebrow: string }) {
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading your overview
      </span>
      <p className="mb-1 text-muted">{eyebrow}</p>
      <div aria-hidden="true">
        <div className="skeleton h-7 w-full max-w-md" />
        <div className="skeleton mt-3 h-4 w-72 max-w-full" />
        <div className="skeleton mt-6 h-2 w-full" />
        <div className="skeleton mt-3 h-3 w-56 max-w-full" />
        <div className="skeleton mb-3 mt-10 h-4 w-32" />
      </div>
      <SkeletonRows rows={3} />
      <div aria-hidden="true" className="mt-8 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-lg border border-line bg-surface px-4 py-3">
            <div className="skeleton h-3 w-20" />
            <div className="skeleton mt-2 h-6 w-12" />
            <div className="skeleton mt-2 h-3 w-28" />
          </div>
        ))}
      </div>
    </div>
  )
}

function FirstRun({ eyebrow }: { eyebrow: string }) {
  return (
    <div>
      <PageHeader
        eyebrow={eyebrow}
        title="Add your first AI system"
        subtitle="Start with one tool your company uses that relies on AI, and we’ll work out its risk tier and what the EU AI Act asks of you."
      />
      <div className="flex flex-wrap gap-2">
        <Link to="/ai-systems" className="btn-primary">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add an AI system
        </Link>
        <Link to="/classification" className="btn-secondary">
          Assess a system
        </Link>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Page */

export default function Dashboard() {
  const user = useAuthStore((state) => state.user)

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
  const systems = (systemsData ?? []) as SystemRow[]

  const {
    data: documentsData,
    isLoading: documentsLoading,
    isError: documentsError,
    error: documentsErrorDetail,
    refetch: refetchDocuments,
  } = useQuery({
    queryKey: ['documents'],
    queryFn: () => documentsApi.list(),
  })
  const documents = (documentsData ?? []) as DocumentRow[]

  // Same query the compliance summary widget runs, so it shares its cache.
  const { data: summary } = useQuery({
    queryKey: ['compliance-widget-summary'],
    queryFn: () => analyticsApi.widgetSummary(),
  })

  const isLoading = systemsLoading || documentsLoading
  const hasError = systemsError || documentsError
  const errorMessage =
    (systemsErrorDetail instanceof Error && systemsErrorDetail.message) ||
    (documentsErrorDetail instanceof Error && documentsErrorDetail.message) ||
    'Check your connection and try again.'

  // The saved section order; until it loads, or if it can't, the default shows
  const { data: savedLayout } = useQuery({
    queryKey: ['dashboard-layout'],
    queryFn: authApi.getDashboardLayout,
    staleTime: 300_000,
  })
  const [customising, setCustomising] = useState(false)

  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  useEffect(() => {
    if (!isLoading && !hasError && (systemsData !== undefined || documentsData !== undefined)) {
      setLastUpdated(new Date())
    }
  }, [isLoading, hasError, systemsData, documentsData])

  const eyebrow = greeting(user?.full_name)

  if (isLoading) {
    return <OverviewSkeleton eyebrow={eyebrow} />
  }

  if (hasError) {
    return (
      <div>
        <PageHeader eyebrow={eyebrow} title="Overview" />
        <ErrorState
          title="Unable to load dashboard"
          message={errorMessage}
          onRetry={() => {
            refetchSystems()
            refetchDocuments()
          }}
        />
      </div>
    )
  }

  if (systems.length === 0) {
    return <FirstRun eyebrow={eyebrow} />
  }

  const total = systems.length
  let ready = 0
  let inProgress = 0
  let decision = 0
  for (const system of systems) {
    const standing = standingOf(system)
    if (standing === 'ready') ready += 1
    else if (standing === 'decision') decision += 1
    else inProgress += 1
  }
  const caption = `${ready} ready, ${inProgress} in progress, ${decision} ${decision === 1 ? 'needs' : 'need'} a decision`

  const steps = buildNextSteps(systems, documents).slice(0, MAX_STEPS)

  const toReview = documents.filter((d) => NEEDS_REVIEW.has(d.status)).length
  const documentsNote =
    documents.length === 0
      ? 'None drafted yet'
      : toReview === 0
        ? 'None waiting for review'
        : `${toReview} ${toReview === 1 ? 'needs' : 'need'} review`
  const highRisk =
    summary?.high_risk ?? systems.filter((s) => riskMeta(s.risk_level)?.level === 'high').length

  const { order, hidden } = resolveSections(savedLayout)
  const visible = order.filter((id) => !hidden.has(id))

  const sections: Record<DashboardSectionId, ReactNode> = {
    next_steps: (
      <section aria-labelledby="next-steps-title">
        <h2 id="next-steps-title" className="section-title mb-1">
          Your next steps
        </h2>
        {steps.length === 0 ? (
          <p className="border-t border-line py-3 text-muted">Nothing needs your attention right now.</p>
        ) : (
          <ul>
            {steps.map((step, i) => (
              <NextStepRow key={step.key} step={step} primary={i === 0} />
            ))}
          </ul>
        )}
      </section>
    ),
    figures: (
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="Documents" value={documents.length} note={documentsNote} to="/documents" />
        <Metric
          label="High-risk systems"
          value={highRisk}
          note={`Duties apply from ${DEADLINE}`}
          to="/ai-systems"
        />
        <Metric
          label="Prompt guard"
          value={
            <span className="block text-[0.9375rem] font-medium leading-snug">
              Check prompts before they reach your models
            </span>
          }
          to="/guard"
        />
      </div>
    ),
    systems: (
      <section aria-labelledby="systems-title">
        <div className="mb-1 flex items-baseline justify-between gap-4">
          <h2 id="systems-title" className="section-title">
            Your AI systems
          </h2>
          <Link to="/ai-systems" className="link text-sm">
            View all
          </Link>
        </div>
        <div aria-hidden="true" className="hidden items-center gap-3 pb-1.5 text-xs text-muted sm:flex">
          <span className="flex-1">System</span>
          <span className="w-28">Risk tier</span>
          <span className="w-36">Status</span>
        </div>
        <ul>
          {systems.slice(0, MAX_SYSTEMS).map((system) => (
            <SystemListItem key={system.id} system={system} />
          ))}
        </ul>
      </section>
    ),
    recently_viewed: <RecentlyViewedSystems />,
  }

  return (
    <div className="space-y-10">
      {customising && (
        <CustomiseDashboardDialog saved={savedLayout} onClose={() => setCustomising(false)} />
      )}
      <div>
        <PageHeader
          eyebrow={eyebrow}
          title={headline(ready, total)}
          subtitle={`${deadlineText(monthsUntil(HIGH_RISK_DEADLINE))} ${workText(total - ready)}`}
          actions={
            <button type="button" onClick={() => setCustomising(true)} className="btn-secondary btn-sm">
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Customise
            </button>
          }
        />
        <SegmentBar
          label={caption}
          segments={[
            { value: ready, tone: 'ok' },
            { value: inProgress, tone: 'warn' },
            { value: decision, tone: 'danger' },
          ]}
        />
        <p className="meta mt-2">{caption}</p>
      </div>

      {visible.length === 0 ? (
        <p className="meta">Every section is hidden. Use Customise to show them again.</p>
      ) : (
        visible.map((id) => <Fragment key={id}>{sections[id]}</Fragment>)
      )}

      {lastUpdated && <p className="meta">Last updated {formatLastUpdated(lastUpdated)}</p>}
    </div>
  )
}
