import { useEffect, useState } from 'react'
import type { Tone } from './risk'

/**
 * Chart colours for recharts, read from the design tokens in index.css so
 * every chart follows the light and dark themes without a palette of its own.
 *
 * Recharts paints SVG attributes, which need real colour strings, so the
 * tokens are resolved here. In components call `useChartTheme()`: it reads
 * the tokens again whenever the theme class on <html> changes.
 *
 * - Axes and legends are muted text; gridlines are hairlines in `line`.
 * - A series takes colour from its meaning: a risk tier or a status uses its
 *   tone (danger, warn, ok); a count or a score uses `ink`.
 * - Tooltips are surface panels with a `line` border.
 */
export interface ChartTheme {
  /** The page behind the chart. Rings around dots use it. */
  background: string
  /** Tooltip panel */
  surface: string
  /** Gridlines and the tooltip border */
  line: string
  /** Baseline under bars and the hover crosshair */
  baseline: string
  /** Axis ticks and legend text */
  muted: string
  /** Tooltip text, and series that are counts or scores */
  ink: string
  /** Series that mean a risk tier or a status */
  tone: Record<Tone, string>
}

type Token =
  | 'canvas'
  | 'surface'
  | 'line'
  | 'line-strong'
  | 'muted'
  | 'ink'
  | 'brand'
  | 'danger'
  | 'warn'
  | 'ok'

/** Reads each token as it is right now, as an `rgb()` colour. */
export function getChartTheme(): ChartTheme {
  const styles = getComputedStyle(document.documentElement)
  const color = (name: Token) => {
    const value = styles.getPropertyValue(`--${name}`).trim()
    // Before the stylesheet loads the variables are empty: use the text colour.
    return value ? `rgb(${value})` : 'currentColor'
  }

  return {
    background: color('canvas'),
    surface: color('surface'),
    line: color('line'),
    baseline: color('line-strong'),
    muted: color('muted'),
    ink: color('ink'),
    tone: {
      danger: color('danger'),
      warn: color('warn'),
      ok: color('ok'),
      brand: color('brand'),
      neutral: color('line-strong'),
    },
  }
}

function sameTheme(a: ChartTheme, b: ChartTheme): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The chart theme, kept in step with the light and dark switch. */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState(getChartTheme)

  useEffect(() => {
    const sync = () =>
      setTheme((current) => {
        const next = getChartTheme()
        return sameTheme(current, next) ? current : next
      })

    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => observer.disconnect()
  }, [])

  return theme
}

/** Props for a quiet axis: muted 12px ticks, no tick marks, no axis line. */
export function axisProps(theme: ChartTheme) {
  return {
    tick: { fill: theme.muted, fontSize: 12 },
    tickLine: false,
    axisLine: false,
  }
}
