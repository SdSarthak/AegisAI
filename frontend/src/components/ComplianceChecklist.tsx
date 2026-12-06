import { useState } from 'react'
import clsx from 'clsx'
import { Badge, ProgressBar } from './ui'

export interface ChecklistItem {
  id: string
  label: string
  article?: string
  required: boolean
}

interface ComplianceChecklistProps {
  systemId?: number
  riskLevel?: 'minimal' | 'limited' | 'high' | 'unacceptable'
  items: ChecklistItem[]
  /** Done items by id. Without it, ticks are kept in this view only. */
  checked?: Record<string, boolean>
  onToggle?: (id: string, done: boolean) => void
}

/**
 * Duties to tick off, one rule-separated row each, with progress above.
 * The parent saves ticks by passing `checked` and `onToggle`.
 */
export default function ComplianceChecklist({ items, checked: checkedProp, onToggle }: ComplianceChecklistProps) {
  const [localChecked, setLocalChecked] = useState<Record<string, boolean>>({})
  const checked = checkedProp ?? localChecked

  const toggle = (id: string) => {
    const done = !checked[id]
    if (onToggle) {
      onToggle(id, done)
    } else {
      setLocalChecked((prev) => ({ ...prev, [id]: done }))
    }
  }

  const done = items.filter((item) => checked[item.id]).length
  const progress = items.length > 0 ? Math.round((done / items.length) * 100) : 0
  const complete = items.length > 0 && done === items.length

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="meta">
          {done} of {items.length} done
        </p>
        <p className="meta">{progress}%</p>
      </div>
      <ProgressBar
        value={done}
        max={items.length}
        tone={complete ? 'ok' : 'brand'}
        label={`${done} of ${items.length} done`}
        className="mt-1.5"
      />

      <ul className="mt-3">
        {items.map((item) => {
          const isChecked = checked[item.id] === true

          return (
            <li key={item.id}>
              <label className="flex cursor-pointer items-start gap-3 border-t border-line py-2.5">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggle(item.id)}
                  className="mt-1 h-4 w-4 flex-none accent-brand"
                />
                <span className="min-w-0 flex-1">
                  <span className={clsx('break-words', isChecked ? 'text-muted line-through' : 'text-ink')}>
                    {item.label}
                  </span>
                  {!item.required && <Badge className="ml-2">Recommended</Badge>}
                </span>
                {item.article && <span className="meta flex-none whitespace-nowrap pt-0.5">{item.article}</span>}
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
