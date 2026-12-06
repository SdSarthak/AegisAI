import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from 'lucide-react'
import Dialog from './Dialog'
import { authApi, type DashboardLayout } from '../services/api'
import { apiErrorMessage } from '../utils/apiError'
import {
  DASHBOARD_SECTIONS,
  resolveSections,
  toLayout,
  type DashboardSectionId,
} from '../utils/dashboardLayout'
import { notify } from '../utils/toast'

export function CustomiseDashboardDialog({
  saved,
  onClose,
}: {
  saved: DashboardLayout | undefined
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const initial = resolveSections(saved)
  const [order, setOrder] = useState(initial.order)
  const [hidden, setHidden] = useState(initial.hidden)

  const save = useMutation({
    mutationFn: authApi.saveDashboardLayout,
    onSuccess: (layout) => {
      queryClient.setQueryData(['dashboard-layout'], layout)
      notify.success('Dashboard saved')
      onClose()
    },
    onError: (err) => notify.error(apiErrorMessage(err, "Couldn't save the dashboard. Try again.")),
  })

  const move = (index: number, by: -1 | 1) => {
    setOrder((current) => {
      const next = [...current]
      const [item] = next.splice(index, 1)
      next.splice(index + by, 0, item)
      return next
    })
  }

  const toggle = (id: DashboardSectionId) => {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const labelOf = (id: DashboardSectionId) => DASHBOARD_SECTIONS.find((s) => s.id === id)!

  return (
    <Dialog
      title="Customise the overview"
      description="Choose which sections show and in what order. The summary at the top always shows."
      onClose={onClose}
    >
      <ol className="mt-5">
        {order.map((id, index) => {
          const section = labelOf(id)
          const checkboxId = `dashboard-section-${id}`
          return (
            <li key={id} className="rule-row">
              <input
                id={checkboxId}
                type="checkbox"
                checked={!hidden.has(id)}
                onChange={() => toggle(id)}
                className="h-4 w-4 flex-none"
              />
              <label htmlFor={checkboxId} className="min-w-0 flex-1 cursor-pointer">
                <span className="block font-medium text-ink">{section.label}</span>
                <span className="meta block">{section.description}</span>
              </label>
              <div className="flex flex-none gap-1">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${section.label} up`}
                  className="btn-icon"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === order.length - 1}
                  aria-label={`Move ${section.label} down`}
                  className="btn-icon"
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          )
        })}
      </ol>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
        <button
          type="button"
          onClick={() => {
            setOrder(DASHBOARD_SECTIONS.map((s) => s.id))
            setHidden(new Set())
          }}
          className="btn-ghost"
        >
          Reset
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => save.mutate(toLayout(order, hidden))}
            disabled={save.isPending}
            className="btn-primary"
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
