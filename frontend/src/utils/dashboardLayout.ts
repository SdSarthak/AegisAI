import type { DashboardLayout } from '../services/api'

export const DASHBOARD_SECTIONS = [
  { id: 'next_steps', label: 'Your next steps', description: 'What to do next, most urgent first' },
  { id: 'figures', label: 'Figures', description: 'Documents, high-risk systems and the prompt guard' },
  { id: 'systems', label: 'Your AI systems', description: 'Each system with its risk tier and status' },
  { id: 'recently_viewed', label: 'Recently viewed', description: 'Systems you opened lately' },
] as const

export type DashboardSectionId = (typeof DASHBOARD_SECTIONS)[number]['id']

const SECTION_IDS: readonly string[] = DASHBOARD_SECTIONS.map((s) => s.id)
const isSectionId = (value: unknown): value is DashboardSectionId =>
  typeof value === 'string' && SECTION_IDS.includes(value)

/**
 * The saved order and hidden sections. The layout is stored as grid items
 * ({ i, x, y }) so it stays compatible with the API's default; unknown ids
 * are ignored and sections missing from it keep their default place.
 */
export function resolveSections(saved: DashboardLayout | undefined): {
  order: DashboardSectionId[]
  hidden: Set<DashboardSectionId>
} {
  const items = [...(saved?.layout ?? [])].sort(
    (a, b) => (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0),
  )
  const order: DashboardSectionId[] = []
  for (const item of items) {
    if (isSectionId(item.i) && !order.includes(item.i)) order.push(item.i)
  }
  for (const section of DASHBOARD_SECTIONS) {
    if (!order.includes(section.id)) order.push(section.id)
  }
  return { order, hidden: new Set((saved?.hidden ?? []).filter(isSectionId)) }
}

export function toLayout(order: DashboardSectionId[], hidden: Set<DashboardSectionId>): DashboardLayout {
  return {
    layout: order.map((i, y) => ({ i, x: 0, y, w: 1, h: 1 })),
    hidden: order.filter((id) => hidden.has(id)),
  }
}
