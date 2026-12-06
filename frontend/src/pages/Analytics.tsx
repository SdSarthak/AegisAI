import { type ReactNode, useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import ComplianceRiskChart from '../components/ComplianceRiskChart'
import GuardAuditLog from '../components/GuardAuditLog'
import { analyticsApi } from '../services/api'
import { formatLastUpdated, parseServerDate } from '../utils/date'
import { axisProps, useChartTheme } from '../utils/chartTheme'
import { RISK, statusMeta } from '../utils/risk'
import { ErrorState, Metric, PageHeader, Spinner } from '../components/ui'

type Summary = {
  totalSystems: number
  /** Average over the systems that have a score, 0 to 100 */
  averageScore: number | null
  compliant: number
  highRisk: number
}

type LineChartPoint = {
  name: string
  score: number
}

type BarChartPoint = {
  name: string
  score: number
}

type RiskData = {
  name: string
  value: number
}

/**
 * Compliance scores are stored from 0 to 100 (AISystem.compliance_score and
 * the daily snapshots), so they are shown as they come, with a % sign.
 */
const SCORE_TICKS = [0, 25, 50, 75, 100]
const percent = (value: number) => `${value}%`
const shortName = (name: string) => (name.length > 28 ? `${name.slice(0, 27)}…` : name)
const SYSTEM_ROW_HEIGHT = 36
const CHART_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 }
const RETRY_HINT = 'Check your connection and try again.'

/* ------------------------------------------------------------- Tooltips */

interface TooltipContentProps {
  active?: boolean
  label?: string | number
  payload?: { value?: number | string; payload?: unknown }[]
}

function TooltipPanel({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-[0.8125rem] leading-snug text-ink">
      {children}
    </div>
  )
}

function ScoreTooltip({ active, label, payload }: TooltipContentProps) {
  const value = payload?.[0]?.value
  if (!active || value == null) return null
  return (
    <TooltipPanel>
      <p className="text-muted">{label}</p>
      <p className="mt-0.5">
        <span className="font-semibold tabular-nums">{value}%</span>{' '}
        <span className="text-muted">compliance score</span>
      </p>
    </TooltipPanel>
  )
}

function SystemTooltip({ active, payload }: TooltipContentProps) {
  const point = payload?.[0]?.payload as BarChartPoint | undefined
  if (!active || !point) return null
  return (
    <TooltipPanel>
      <p className="font-medium">{point.name}</p>
      <p className="mt-0.5">
        <span className="font-semibold tabular-nums">{point.score}%</span>{' '}
        <span className="text-muted">compliance score</span>
      </p>
    </TooltipPanel>
  )
}

/** Props recharts passes to a custom dot */
interface DotProps {
  cx?: number
  cy?: number
  index?: number
  value?: number
  key?: string
}

/* --------------------------------------------------------------- Layout */

function ChartSection({
  id,
  title,
  description,
  aside,
  children,
}: {
  id: string
  title: string
  description: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="min-w-0 border-t border-line pt-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="section-title">
            {title}
          </h2>
          <p className="meta mt-0.5">{description}</p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

function ChartLoading({ label }: { label: string }) {
  return (
    <div className="grid h-72 place-items-center">
      <Spinner label={label} />
    </div>
  )
}

function ChartMessage({ title, message }: { title: string; message?: string }) {
  return (
    <div className="grid min-h-40 place-content-center px-6 py-8 text-center sm:h-72 sm:py-0">
      <p className="font-medium text-ink">{title}</p>
      {message && <p className="meta mx-auto mt-1 max-w-[40ch]">{message}</p>}
    </div>
  )
}

/** The numbers behind a chart, for screen readers. */
function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string
  columns: [string, string]
  rows: [string, string][]
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{columns[0]}</th>
          <th scope="col">{columns[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([first, second], i) => (
          <tr key={`${first}-${i}`}>
            <td>{first}</td>
            <td>{second}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function MetricsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <span role="status" className="sr-only">
        Loading summary
      </span>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} aria-hidden="true" className="rounded-lg border border-line bg-surface px-4 py-3">
          <div className="skeleton h-3 w-24" />
          <div className="skeleton mt-2 h-6 w-14" />
        </div>
      ))}
    </div>
  )
}

/**
 * Stands in for ComplianceRiskChart while its data loads or if it fails.
 * The heading mirrors the one that component renders, so nothing jumps.
 */
function RiskChartPlaceholder({ children }: { children: ReactNode }) {
  return (
    <ChartSection
      id="analytics-risk-tiers"
      title="Systems by risk tier"
      description="How your AI systems split across the EU AI Act risk tiers."
    >
      {children}
    </ChartSection>
  )
}

/* ------------------------------------------------------------------ Page */

export default function Analytics() {
  const chart = useChartTheme()
  const [summary, setSummary] = useState<Summary | null>(null)
  const [lineChartData, setLineChartData] = useState<LineChartPoint[]>([])
  const [barChartData, setBarChartData] = useState<BarChartPoint[]>([])
  const [riskPieData, setRiskPieData] = useState<RiskData[]>([])
  const [loadingSummary, setLoadingSummary] = useState(true)
  const [loadingTimeline, setLoadingTimeline] = useState(true)
  const [loadingSystems, setLoadingSystems] = useState(true)
  const [errorSummary, setErrorSummary] = useState<string | null>(null)
  const [errorTimeline, setErrorTimeline] = useState<string | null>(null)
  const [errorSystems, setErrorSystems] = useState<string | null>(null)
  const [selectedSystemId, setSelectedSystemId] = useState<number | null>(null)
  const [systemOptions, setSystemOptions] = useState<{ id: number; name: string }[]>([])
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)

  // One authenticated request feeds both the metrics and the risk tier chart.
  const fetchSummary = useCallback(async () => {
    setLoadingSummary(true)
    setErrorSummary(null)
    try {
      const json = await analyticsApi.summary()
      setSummary({
        totalSystems: json.total_systems ?? 0,
        averageScore: json.average_compliance_score ?? null,
        compliant: json.compliance_statuses?.compliant ?? 0,
        highRisk: json.counts?.high ?? 0,
      })
      setRiskPieData([
        { name: 'Minimal Risk', value: json.counts?.minimal || 0 },
        { name: 'Limited Risk', value: json.counts?.limited || 0 },
        { name: 'High Risk', value: json.counts?.high || 0 },
        { name: 'Unacceptable Risk', value: json.counts?.unacceptable || 0 },
      ])
      setLastUpdated(new Date())
    } catch {
      setErrorSummary('Couldn’t load the summary')
      setRiskPieData([])
    } finally {
      setLoadingSummary(false)
    }
  }, [])

  const fetchComplianceTimeline = useCallback(async (systemId: number) => {
    setLoadingTimeline(true)
    setErrorTimeline(null)
    try {
      const json = await analyticsApi.complianceTimeline(systemId)
      const snapshots = json.snapshots || []
      const mapped: LineChartPoint[] = snapshots.map((s: { snapshotted_at: string; compliance_score: number }) => {
        const date = parseServerDate(s.snapshotted_at)
        const label = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        return {
          name: label,
          score: s.compliance_score != null ? Math.round(s.compliance_score) : 0,
        }
      })
      setLineChartData(mapped)
    } catch {
      setErrorTimeline('Couldn’t load the timeline')
    } finally {
      setLoadingTimeline(false)
    }
  }, [])

  const fetchSystemRisk = useCallback(async () => {
    setLoadingSystems(true)
    setErrorSystems(null)
    try {
      const systems = await analyticsApi.systemRisk()
      const options = systems.map((s: { id: number; name: string }) => ({ id: s.id, name: s.name }))
      setSystemOptions(options)
      if (options.length > 0) {
        setSelectedSystemId((prev) => (prev === null ? options[0].id : prev))
      }
      // The endpoint calls it risk_score, but the value is the system's compliance score.
      const mapped: BarChartPoint[] = systems.map((s: { name: string; risk_score: number }) => ({
        name: s.name,
        score: s.risk_score != null ? Math.round(s.risk_score) : 0,
      }))
      setBarChartData(mapped)
    } catch {
      setErrorSystems('Couldn’t load your systems')
    } finally {
      setLoadingSystems(false)
    }
  }, [])

  useEffect(() => {
    fetchSummary()
    fetchSystemRisk()
  }, [fetchSummary, fetchSystemRisk])

  useEffect(() => {
    if (selectedSystemId !== null) {
      fetchComplianceTimeline(selectedSystemId)
    }
  }, [selectedSystemId, fetchComplianceTimeline])

  const selectedName = systemOptions.find((o) => o.id === selectedSystemId)?.name
  const lastIndex = lineChartData.length - 1

  /** The latest point gets a dot and its value, so the current score reads at a glance. */
  const renderEndDot = ({ cx, cy, index, value, key }: DotProps) =>
    index === lastIndex && cx != null && cy != null ? (
      <g key={key}>
        <circle cx={cx} cy={cy} r={4} fill={chart.ink} stroke={chart.background} strokeWidth={2} />
        {value != null && (
          <text x={cx + 9} y={cy} dominantBaseline="central" fill={chart.ink} fontSize={12} fontWeight={600}>
            {percent(value)}
          </text>
        )}
      </g>
    ) : (
      <g key={key} />
    )

  const systemPicker =
    systemOptions.length > 1 ? (
      <div className="flex items-center gap-2">
        <label htmlFor="analytics-system" className="meta">
          System
        </label>
        <select
          id="analytics-system"
          value={selectedSystemId ?? ''}
          onChange={(e) => setSelectedSystemId(Number(e.target.value))}
          className="field h-8 w-auto max-w-[14rem] py-0 pl-2.5 text-[0.8125rem]"
        >
          {systemOptions.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.name}
            </option>
          ))}
        </select>
      </div>
    ) : selectedName ? (
      <p className="meta">{selectedName}</p>
    ) : null

  let timeline: ReactNode
  if (selectedSystemId === null) {
    timeline = loadingSystems ? (
      <ChartLoading label="Loading timeline" />
    ) : errorSystems ? (
      <ChartMessage title="No timeline to show" message="Your AI systems didn’t load." />
    ) : (
      <ChartMessage title="No systems yet" message="Add an AI system to see its compliance score over time." />
    )
  } else if (errorTimeline) {
    timeline = (
      <ErrorState
        title={errorTimeline}
        message={RETRY_HINT}
        onRetry={() => fetchComplianceTimeline(selectedSystemId)}
      />
    )
  } else if (lineChartData.length === 0) {
    timeline = loadingTimeline ? (
      <ChartLoading label="Loading timeline" />
    ) : (
      <ChartMessage title="No snapshots yet" message="A score is saved once a day for each system that has one." />
    )
  } else {
    timeline = (
      <>
        {/* While another system loads, the last chart stays in place, dimmed. */}
        <div aria-busy={loadingTimeline} className={clsx('h-72 transition-opacity', loadingTimeline && 'opacity-50')}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={lineChartData}
              margin={{ ...CHART_MARGIN, right: 44 }}
              accessibilityLayer
              role="img"
              aria-label={`Line chart of the compliance score for ${selectedName ?? 'this system'} over the last 30 days`}
            >
              <CartesianGrid vertical={false} stroke={chart.line} />
              <XAxis
                dataKey="name"
                {...axisProps(chart)}
                axisLine={{ stroke: chart.baseline }}
                tickMargin={8}
                minTickGap={24}
              />
              <YAxis {...axisProps(chart)} domain={[0, 100]} ticks={SCORE_TICKS} tickFormatter={percent} width={44} />
              <Tooltip
                content={<ScoreTooltip />}
                cursor={{ stroke: chart.baseline, strokeWidth: 1 }}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="score"
                name="Compliance score"
                stroke={chart.ink}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={renderEndDot}
                activeDot={{ r: 4, fill: chart.ink, stroke: chart.background, strokeWidth: 2 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <DataTable
          caption={`Compliance score by day for ${selectedName ?? 'this system'}`}
          columns={['Day', 'Score']}
          rows={lineChartData.map((p): [string, string] => [p.name, percent(p.score)])}
        />
      </>
    )
  }

  let systems: ReactNode
  if (loadingSystems) {
    systems = <ChartLoading label="Loading systems" />
  } else if (errorSystems) {
    systems = <ErrorState title={errorSystems} message={RETRY_HINT} onRetry={fetchSystemRisk} />
  } else if (barChartData.length === 0) {
    systems = (
      <ChartMessage title="No systems registered yet" message="Add an AI system to see its compliance score here." />
    )
  } else if (!barChartData.some((p) => p.score > 0)) {
    // The API reports a missing score as 0, so all zeros means no system has been scored yet.
    systems = (
      <ChartMessage
        title="No scores yet"
        message="Each system’s compliance score shows here once it has been scored."
      />
    )
  } else {
    // Horizontal bars, so system names have room to be read in full.
    systems = (
      <>
        <div style={{ height: barChartData.length * SYSTEM_ROW_HEIGHT + 32 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              layout="vertical"
              data={barChartData}
              margin={{ ...CHART_MARGIN, right: 16 }}
              accessibilityLayer
              role="img"
              aria-label="Bar chart of the compliance score for each AI system"
            >
              <CartesianGrid horizontal={false} stroke={chart.line} />
              <XAxis
                type="number"
                {...axisProps(chart)}
                domain={[0, 100]}
                ticks={SCORE_TICKS}
                tickFormatter={percent}
              />
              <YAxis
                type="category"
                dataKey="name"
                {...axisProps(chart)}
                axisLine={{ stroke: chart.baseline }}
                width={188}
                tickFormatter={shortName}
              />
              <Tooltip
                content={<SystemTooltip />}
                cursor={{ fill: chart.line, fillOpacity: 0.5 }}
                isAnimationActive={false}
              />
              <Bar dataKey="score" name="Compliance score" fill={chart.ink} radius={[0, 4, 4, 0]} maxBarSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <DataTable
          caption="Compliance score by system"
          columns={['System', 'Score']}
          rows={barChartData.map((p): [string, string] => [p.name, percent(p.score)])}
        />
      </>
    )
  }

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Compliance score trends and risk analysis"
        actions={
          lastUpdated && (
            <p className="meta">
              Last updated <time dateTime={lastUpdated.toISOString()}>{formatLastUpdated(lastUpdated)}</time>
            </p>
          )
        }
      />

      <div className="space-y-10">
        <section aria-label="Summary">
          {loadingSummary ? (
            <MetricsSkeleton />
          ) : errorSummary ? (
            <ErrorState title={errorSummary} message={RETRY_HINT} onRetry={fetchSummary} />
          ) : summary ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="AI systems" value={summary.totalSystems} />
              <Metric
                label="Average compliance score"
                // The API sends 0 when no system has a score yet.
                value={summary.averageScore ? percent(Math.round(summary.averageScore)) : '—'}
                note={summary.averageScore ? 'Across systems with a score' : 'No scores yet'}
              />
              <Metric
                label={statusMeta('compliant').label}
                value={summary.compliant}
                note={summary.totalSystems > 0 ? `of ${summary.totalSystems} systems` : undefined}
              />
              <Metric
                label="High-risk systems"
                value={summary.highRisk}
                tone={summary.highRisk > 0 ? 'danger' : undefined}
                note={RISK.high.when}
              />
            </div>
          ) : null}
        </section>

        <div className="grid gap-10 lg:grid-cols-2">
          <ChartSection
            id="analytics-timeline"
            title="Compliance score over time"
            description="Daily snapshots from the last 30 days"
            aside={systemPicker}
          >
            {timeline}
          </ChartSection>

          <ChartSection
            id="analytics-systems"
            title="Compliance score by system"
            description="The current score of each AI system"
          >
            {systems}
          </ChartSection>
        </div>

        {loadingSummary ? (
          <RiskChartPlaceholder>
            <Spinner label="Loading risk distribution" />
          </RiskChartPlaceholder>
        ) : riskPieData.length === 0 ? (
          <RiskChartPlaceholder>
            <p className="text-muted">No analytics data available.</p>
          </RiskChartPlaceholder>
        ) : (
          <ComplianceRiskChart data={riskPieData} />
        )}

        <GuardAuditLog />
      </div>
    </div>
  )
}
