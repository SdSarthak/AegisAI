import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { aiSystemsApi, classificationApi, saveChecklist } from '../services/api'
import { recordRecentlyViewed } from '../utils/recentlyViewed'
import { notify } from '../utils/toast'
import { RISK, riskMeta, type RiskLevel } from '../utils/risk'
import ComplianceChecklist, { type ChecklistItem } from '../components/ComplianceChecklist'
import CopyButton from '../components/CopyButton'
import ClassificationExtras from '../components/ClassificationExtras'
import { ErrorState, PageHeader, ProgressBar, Stamp, type Crumb } from '../components/ui'

interface ClassificationResult {
  risk_level: string
  confidence: number
  reasoning?: string
  reasons: string[]
  requirements: string[]
  next_steps: string[]
  /** The tier's checklist; ticks on it set the compliance score. */
  checklist?: ChecklistItem[]
  /** Saved ticks, when the result belongs to a system. */
  checklist_progress?: Record<string, boolean> | null
}

function buildClassificationReport(result: ClassificationResult): string {
  return [
    `Risk level: ${result.risk_level}`,
    `Confidence: ${Math.round(result.confidence * 100)}%`,
    '',
    'Reasoning',
    result.reasoning || result.reasons.join('\n'),
    '',
    'Legal requirements',
    ...result.requirements.map((req, index) => `${index + 1}. ${req}`),
    '',
    'Action plan',
    ...result.next_steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n')
}

/**
 * The questionnaire payload sent to the classify endpoint. Nothing starts
 * chosen: every field is set by a step that needs an explicit answer, and all
 * of them are always sent, so the backend's own defaults never apply.
 */
const INITIAL_ANSWERS = {
  // Article 5, prohibited practices. `biometric_categorisation` (with an s)
  // is the ban; `biometric_categorization` below is the transparency duty.
  social_scoring: false,
  realtime_biometric_public: false,
  biometric_categorisation: false,
  subliminal_manipulation: false,
  exploits_vulnerable_groups: false,
  use_case_category: '',
  is_safety_component: false,
  affects_fundamental_rights: false,
  uses_biometric_data: false,
  makes_automated_decisions: false,
  hr_recruitment_screening: false,
  hr_promotion_termination: false,
  credit_worthiness: false,
  insurance_risk_assessment: false,
  law_enforcement: false,
  border_control: false,
  justice_system: false,
  education_vocational_training: false,
  interacts_with_humans: false,
  generates_synthetic_content: false,
  emotion_recognition: false,
  biometric_categorization: false,
}

type Answers = typeof INITIAL_ANSWERS
type YesNoField = { [K in keyof Answers]: Answers[K] extends boolean ? K : never }[keyof Answers]

/** One answer from a list, stored in a text field. */
interface PickOneStep {
  kind: 'one'
  id: string
  field: 'use_case_category'
  question: string
  help: string
  options: { value: string; label: string }[]
}

/** Any number of yes/no fields, plus "None of these" so that no is an explicit answer. */
interface PickManyStep {
  kind: 'many'
  id: string
  question: string
  help: string
  options: { field: YesNoField; label: string; help: string; note?: string }[]
}

type Step = PickOneStep | PickManyStep

const STEPS: Step[] = [
  {
    kind: 'many',
    id: 'prohibited',
    question: 'Does the system do any of these?',
    help: 'Tick all that apply. These practices are banned under Article 5.',
    options: [
      {
        field: 'social_scoring',
        label: 'Scores people on their social behaviour or personal traits',
        help: 'Article 5(1)(c)',
      },
      {
        field: 'realtime_biometric_public',
        label: 'Identifies people from their face or body in real time in public places',
        help: 'Article 5(1)(h)',
      },
      {
        field: 'biometric_categorisation',
        label: 'Uses biometric data to infer race, political views, religion or sexual orientation',
        help: 'Article 5(1)(g)',
      },
      {
        field: 'subliminal_manipulation',
        label: 'Manipulates people below their awareness in ways that can harm them',
        help: 'Article 5(1)(a)',
      },
      {
        field: 'exploits_vulnerable_groups',
        label: 'Exploits people’s age, disability or social or economic situation',
        help: 'Article 5(1)(b)',
      },
    ],
  },
  {
    kind: 'one',
    id: 'purpose',
    field: 'use_case_category',
    question: 'What is the system mainly used for?',
    help: 'Pick the closest match.',
    options: [
      { value: 'hr_recruitment', label: 'Hiring and HR' },
      { value: 'credit_scoring', label: 'Credit scoring' },
      { value: 'healthcare', label: 'Healthcare' },
      { value: 'education', label: 'Education' },
      { value: 'customer_service', label: 'Customer service' },
      { value: 'other', label: 'Something else' },
    ],
  },
  {
    kind: 'many',
    id: 'areas',
    question: 'Is it used for any of these?',
    help: 'Tick all that apply. The AI Act treats each of these as high risk (Article 6 and Annex III).',
    options: [
      {
        field: 'hr_recruitment_screening',
        label: 'Screening CVs or ranking candidates',
        help: 'Filters CVs or ranks the people who apply for a job.',
      },
      {
        field: 'hr_promotion_termination',
        label: 'Promotion or dismissal decisions',
        help: 'Influences decisions about someone’s employment.',
      },
      {
        field: 'education_vocational_training',
        label: 'Access to education or training',
        help: 'Decides who gets into a school or training course, or where they are placed.',
      },
      {
        field: 'credit_worthiness',
        label: 'Credit checks',
        help: 'Judges whether someone is creditworthy, or gives them a credit score.',
      },
      {
        field: 'insurance_risk_assessment',
        label: 'Insurance pricing or eligibility',
        help: 'Rates someone’s risk to set their price or decide whether they can be insured.',
      },
      {
        field: 'law_enforcement',
        label: 'Law enforcement',
        help: 'Used by the police or judicial authorities to make decisions.',
      },
      {
        field: 'border_control',
        label: 'Border control and migration',
        help: 'Used in decisions on visas, asylum or border checks.',
      },
      {
        field: 'justice_system',
        label: 'Courts and legal aid',
        help: 'Helps courts or legal processes reach decisions.',
      },
      {
        field: 'is_safety_component',
        label: 'Safety part of a regulated product',
        help: 'Part of a product covered by EU safety law.',
      },
    ],
  },
  {
    kind: 'many',
    id: 'people',
    question: 'How does it affect people?',
    help: 'Tick all that apply.',
    options: [
      {
        field: 'affects_fundamental_rights',
        label: 'It affects people’s rights or opportunities',
        help: 'Such as their job, their education or their access to essential services.',
      },
      {
        field: 'makes_automated_decisions',
        label: 'It decides without a person reviewing',
        help: 'Its decisions take effect without meaningful human review.',
      },
      {
        field: 'uses_biometric_data',
        label: 'It uses biometric data',
        help: 'Such as fingerprints, face scans or other biometrics.',
      },
    ],
  },
  {
    kind: 'many',
    id: 'transparency',
    question: 'Does it do any of these?',
    help: 'Tick all that apply. People must be told when they deal with these (Article 50).',
    options: [
      {
        field: 'interacts_with_humans',
        label: 'Talks directly with people',
        help: 'Such as a chatbot or a virtual assistant.',
      },
      {
        field: 'emotion_recognition',
        label: 'Recognises emotions',
        help: 'Detects or analyses how people feel.',
        note: 'Reading the emotions of employees or students is banned under Article 5(1)(f), except for medical or safety reasons.',
      },
      {
        field: 'generates_synthetic_content',
        label: 'Generates images, audio, video or text',
        help: 'Such as deepfakes or other synthetic media.',
      },
      {
        field: 'biometric_categorization',
        label: 'Sorts people into groups from biometric data',
        help: 'Such as by age range.',
      },
    ],
  },
]

/** In-progress answers are kept per system, so an expired session doesn't lose them. */
const draftKey = (systemId?: string) => `aegis:assessment-draft:${systemId ?? 'new'}`

interface Draft {
  answers: Answers
  noneChosen: Record<string, boolean>
  step: number
}

/** Known answers only, each of the right type; anything else stays blank. */
function pickAnswers(saved: unknown): Answers {
  const next = { ...INITIAL_ANSWERS }
  if (!saved || typeof saved !== 'object') return next
  const source = saved as Record<string, unknown>
  const target: Record<string, unknown> = next
  for (const key of Object.keys(INITIAL_ANSWERS)) {
    if (typeof source[key] === typeof target[key]) target[key] = source[key]
  }
  return next
}

/** Saved answers were explicit, so a step with nothing ticked was "None of these". */
function noneChosenFor(answers: Answers): Record<string, boolean> {
  const none: Record<string, boolean> = {}
  for (const s of STEPS) {
    if (s.kind === 'many' && !s.options.some((option) => answers[option.field])) none[s.id] = true
  }
  return none
}

function readDraft(systemId?: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(systemId))
    if (!raw) return null
    const draft = JSON.parse(raw) as Partial<Draft> | null
    if (!draft || typeof draft !== 'object' || !draft.answers) return null
    const step = typeof draft.step === 'number' && draft.step >= 0 && draft.step < STEPS.length ? draft.step : 0
    const noneChosen = draft.noneChosen && typeof draft.noneChosen === 'object' ? draft.noneChosen : {}
    return { answers: pickAnswers(draft.answers), noneChosen, step }
  } catch {
    return null
  }
}

function clearDraft(systemId?: string) {
  try {
    localStorage.removeItem(draftKey(systemId))
  } catch {
    // Storage can be blocked; the draft is only a convenience.
  }
}

interface Obligation {
  text: string
  article?: string
}

/** Everything the AI Act asks of each tier, shown under the result for reference. */
const TIER_OBLIGATIONS: Record<RiskLevel, { summary: string; description: string; obligations: Obligation[] }> = {
  unacceptable: {
    summary: 'Obligations for prohibited systems',
    description: 'This AI system is prohibited under Article 5 of the EU AI Act.',
    obligations: [
      { text: 'Cease deployment and operation of the AI system' },
      { text: 'Preserve records relating to design, deployment, use and classification' },
      { text: 'Consult legal counsel before any further development or redeployment' },
    ],
  },
  high: {
    summary: 'Obligations for high-risk systems',
    description:
      'This AI system must meet the EU AI Act requirements for high-risk systems before being placed on the market or put into service.',
    obligations: [
      { text: 'Implement a quality management system', article: 'Article 17' },
      { text: 'Prepare technical documentation', article: 'Article 11 and Annex IV' },
      { text: 'Complete the applicable conformity assessment', article: 'Article 43' },
      { text: 'Establish and maintain a risk management system', article: 'Article 9' },
      { text: 'Apply data governance and data management practices', article: 'Article 10' },
      { text: 'Provide transparency information and instructions for use', article: 'Article 13' },
      { text: 'Enable effective human oversight', article: 'Article 14' },
      { text: 'Ensure accuracy, robustness and cybersecurity', article: 'Article 15' },
      { text: 'Register the system in the EU database where required', article: 'Article 49' },
      { text: 'Apply CE marking before placing the system on the market', article: 'Article 48' },
      { text: 'Operate post-market monitoring', article: 'Article 72' },
      { text: 'Report serious incidents as required', article: 'Article 73' },
    ],
  },
  limited: {
    summary: 'Obligations for limited-risk systems',
    description: 'This AI system is subject to transparency obligations under Article 50 of the EU AI Act.',
    obligations: [
      { text: 'Disclose AI interaction to users', article: 'Article 50(1)' },
      { text: 'Label AI-generated or manipulated content', article: 'Article 50(4)' },
      { text: 'Inform people exposed to emotion recognition systems', article: 'Article 50(3)' },
    ],
  },
  minimal: {
    summary: 'Obligations for minimal-risk systems',
    description: 'This AI system has no mandatory EU AI Act obligations based on the current classification.',
    obligations: [
      { text: 'No mandatory obligations apply' },
      { text: 'Document the classification reasoning' },
      { text: 'Re-evaluate the classification if the system scope or intended use changes' },
    ],
  },
}

/** A trailing "(Article 9)" becomes the item's article, so the plain words come first. */
const ARTICLE_SUFFIX = /\s*\(((?:Article|Art\.)\s[^)]*)\)\.?\s*$/

function toChecklistItems(lines: string[], required: boolean): ChecklistItem[] {
  return lines.map((line, index) => {
    const match = ARTICLE_SUFFIX.exec(line)
    return {
      id: `duty-${index}`,
      label: match ? line.slice(0, match.index) : line,
      article: match?.[1],
      required,
    }
  })
}

export default function Classification() {
  const { systemId } = useParams()
  const queryClient = useQueryClient()
  // Answers in progress from an earlier visit win over the saved ones.
  const [draft] = useState(() => readDraft(systemId))
  const [step, setStep] = useState(draft?.step ?? 0)
  const [result, setResult] = useState<ClassificationResult | null>(null)
  const [formData, setFormData] = useState<Answers>(draft?.answers ?? INITIAL_ANSWERS)
  // Steps where the person chose "None of these". Interface only: never sent.
  const [noneChosen, setNoneChosen] = useState<Record<string, boolean>>(draft?.noneChosen ?? {})
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const edited = useRef(false)
  const prefilled = useRef(Boolean(draft))
  const [showError, setShowError] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const fieldsetRef = useRef<HTMLFieldSetElement>(null)
  const focusHeading = useRef(false)

  // Fetch the system so we can label the "Recently Viewed" entry with its
  // name and risk level (issue #1344). Only runs when opening an existing
  // system, not the standalone classify-without-saving flow.
  const { data: system } = useQuery({
    queryKey: ['ai-system', systemId],
    queryFn: () => aiSystemsApi.get(parseInt(systemId as string)),
    enabled: Boolean(systemId),
  })

  useEffect(() => {
    if (system) {
      recordRecentlyViewed({
        id: system.id,
        name: system.name,
        risk_level: system.risk_level ?? null,
      })
    }
  }, [system])

  // Reassessing: start from the system's saved answers.
  useEffect(() => {
    if (!system || prefilled.current || edited.current) return
    prefilled.current = true
    const saved = system.questionnaire_responses
    if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
      const answers = pickAnswers(saved)
      setFormData(answers)
      setNoneChosen(noneChosenFor(answers))
    }
  }, [system])

  useEffect(() => {
    if (!edited.current) return
    try {
      localStorage.setItem(draftKey(systemId), JSON.stringify({ answers: formData, noneChosen, step }))
    } catch {
      // Storage can be full or blocked; the draft is only a convenience.
    }
  }, [formData, noneChosen, step, systemId])

  const classifyMutation = useMutation({
    mutationFn: () => {
      if (systemId) {
        return classificationApi.classifyAndSave(parseInt(systemId), formData)
      }
      return classificationApi.classify(formData)
    },
    onSuccess: (data) => {
      const res = data as ClassificationResult
      focusHeading.current = true
      setTicks(res.checklist_progress ?? {})
      setResult(res)
      edited.current = false
      clearDraft(systemId)
      if (systemId) {
        queryClient.invalidateQueries({ queryKey: ['ai-systems'] })
        queryClient.invalidateQueries({ queryKey: ['ai-system', systemId] })
      }
    },
    onError: () => {
      setResult(null)
    },
  })

  // After a step change or a result, move focus to the new heading so
  // keyboard and screen reader users start at the top of what changed.
  useEffect(() => {
    if (!focusHeading.current) return
    focusHeading.current = false
    headingRef.current?.focus()
  }, [step, result])

  const current = STEPS[step]
  const isLast = step === STEPS.length - 1

  const goTo = (next: number) => {
    focusHeading.current = true
    setShowError(false)
    setStep(next)
  }

  const isAnswered = (s: Step) =>
    s.kind === 'one'
      ? s.options.some((option) => option.value === formData[s.field])
      : noneChosen[s.id] === true || s.options.some((option) => formData[option.field])

  const handleContinue = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!isAnswered(current)) {
      setShowError(true)
      fieldsetRef.current?.querySelector('input')?.focus()
      return
    }
    if (!isLast) {
      goTo(step + 1)
      return
    }
    // Every step needs an answer before anything is sent.
    const unanswered = STEPS.findIndex((s) => !isAnswered(s))
    if (unanswered !== -1) {
      goTo(unanswered)
      setShowError(true)
      return
    }
    classifyMutation.mutate()
  }

  // Saved straight away; a failed save puts the tick back.
  const toggleTick = (id: string, done: boolean) => {
    const before = ticks[id] === true
    setTicks((prev) => ({ ...prev, [id]: done }))
    if (!systemId || !result?.checklist?.length) return
    saveChecklist(parseInt(systemId), { [id]: done })
      .then(() => queryClient.invalidateQueries({ queryKey: ['ai-systems'] }))
      .catch(() => {
        setTicks((prev) => ({ ...prev, [id]: before }))
        notify.error('Couldn’t save that change to the checklist. Try again.')
      })
  }

  const pickOne = (s: PickOneStep, value: string) => {
    edited.current = true
    setFormData((prev) => ({ ...prev, [s.field]: value }))
    setShowError(false)
  }

  const toggleField = (s: PickManyStep, field: YesNoField, value: boolean) => {
    edited.current = true
    setFormData((prev) => ({ ...prev, [field]: value }))
    if (value) {
      setNoneChosen((prev) => ({ ...prev, [s.id]: false }))
    }
    setShowError(false)
  }

  const toggleNone = (s: PickManyStep, value: boolean) => {
    edited.current = true
    if (value) {
      setFormData((prev) => {
        const next = { ...prev }
        for (const option of s.options) {
          next[option.field] = false
        }
        return next
      })
    }
    setNoneChosen((prev) => ({ ...prev, [s.id]: value }))
    setShowError(false)
  }

  // Answers are kept, as before, so the person can adjust and run it again.
  const changeAnswers = () => {
    focusHeading.current = true
    setResult(null)
    setShowError(false)
    setStep(0)
  }

  const crumbs: Crumb[] | undefined = systemId
    ? [{ label: 'AI systems', to: '/ai-systems' }, { label: system?.name ?? `System ${systemId}` }]
    : undefined

  const renderStep = (s: Step) => {
    const helpId = `${s.id}-help`
    const errorId = `${s.id}-error`

    return (
      <form noValidate onSubmit={handleContinue}>
        <div className="mb-6 flex items-center gap-3">
          <ProgressBar
            value={step + 1}
            max={STEPS.length}
            label={`Step ${step + 1} of ${STEPS.length}`}
            className="flex-1"
          />
          <span aria-hidden="true" className="meta whitespace-nowrap">
            Step {step + 1} of {STEPS.length}
          </span>
        </div>

        <fieldset
          ref={fieldsetRef}
          aria-describedby={showError ? `${helpId} ${errorId}` : helpId}
          className="min-w-0"
        >
          <legend>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-[1.0625rem] font-semibold leading-snug text-ink focus:outline-none"
            >
              {s.question}
            </h2>
          </legend>
          <p id={helpId} className="meta mb-3 mt-0.5">
            {s.help}
          </p>

          <div className="space-y-2">
            {s.kind === 'one' ? (
              s.options.map((option) => (
                <label key={option.value} className="choice">
                  <input
                    type="radio"
                    name={s.field}
                    value={option.value}
                    checked={formData[s.field] === option.value}
                    onChange={() => pickOne(s, option.value)}
                    className="h-4 w-4 flex-none accent-brand"
                  />
                  {option.label}
                </label>
              ))
            ) : (
              <>
                {s.options.map((option) => {
                  // The label names the checkbox; help and note describe it.
                  const optionId = `${s.id}-${option.field}`
                  return (
                    <label key={option.field} className="choice items-start">
                      <input
                        type="checkbox"
                        checked={formData[option.field]}
                        onChange={(e) => toggleField(s, option.field, e.target.checked)}
                        aria-labelledby={`${optionId}-label`}
                        aria-describedby={
                          option.note ? `${optionId}-help ${optionId}-note` : `${optionId}-help`
                        }
                        className="mt-1 h-4 w-4 flex-none accent-brand"
                      />
                      <span className="min-w-0">
                        <span id={`${optionId}-label`} className="block">
                          {option.label}
                        </span>
                        <span id={`${optionId}-help`} className="meta block">
                          {option.help}
                        </span>
                        {option.note && (
                          <span id={`${optionId}-note`} className="mt-1 block text-[0.8125rem] text-ink">
                            {option.note}
                          </span>
                        )}
                      </span>
                    </label>
                  )
                })}
                <label className="choice">
                  <input
                    type="checkbox"
                    checked={noneChosen[s.id] === true}
                    onChange={(e) => toggleNone(s, e.target.checked)}
                    className="h-4 w-4 flex-none accent-brand"
                  />
                  None of these
                </label>
              </>
            )}
          </div>

          {showError && (
            <p id={errorId} role="alert" className="field-error">
              {s.kind === 'one'
                ? 'Choose an answer to continue.'
                : 'Tick what applies, or “None of these”, to continue.'}
            </p>
          )}
        </fieldset>

        {isLast && classifyMutation.isError && (
          <div className="mt-5">
            <ErrorState
              title="We couldn’t get a result"
              message={
                classifyMutation.error instanceof Error
                  ? classifyMutation.error.message
                  : 'Unable to classify this system right now.'
              }
            />
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {step > 0 && (
            <button
              type="button"
              onClick={() => goTo(step - 1)}
              disabled={classifyMutation.isPending}
              className="btn-secondary"
            >
              Back
            </button>
          )}
          <button type="submit" disabled={classifyMutation.isPending} className="btn-primary">
            {!isLast ? 'Continue' : classifyMutation.isPending ? 'Checking…' : 'See result'}
          </button>
        </div>
      </form>
    )
  }

  const renderResult = (res: ClassificationResult) => {
    const meta = riskMeta(res.risk_level) ?? RISK.minimal
    const reference = TIER_OBLIGATIONS[meta.level]
    // The API's own requirements when it sends any, otherwise the tier's usual duties.
    // For a prohibited system the API sends a statement of the ban, which is not a task.
    const useApi = res.requirements.length > 0 && meta.level !== 'unacceptable'
    const items = res.checklist?.length
      ? res.checklist
      : toChecklistItems(useApi ? res.requirements : meta.duties, meta.level !== 'minimal')
    const hasReasons = Boolean(res.reasoning) || res.reasons.length > 0

    return (
      <>
        <section aria-labelledby="assessment-result" className="sheet p-5 sm:p-6">
          <div className="flex flex-col-reverse items-start gap-3 sm:flex-row sm:justify-between sm:gap-6">
            <div className="min-w-0 flex-1">
              <p className="meta">{system?.name ? `Result for ${system.name}` : 'Your result'}</p>
              <h2
                id="assessment-result"
                ref={headingRef}
                tabIndex={-1}
                className="display mt-1 text-[1.625rem] leading-tight focus:outline-none"
              >
                {meta.label}
              </h2>
              <p className="mt-1.5 text-ink">{meta.when}</p>
              <p className="meta">
                {meta.basis} · {Math.round(res.confidence * 100)}% confidence
              </p>
            </div>
            <Stamp text={meta.stamp} tone={meta.tone} className="mt-1 flex-none sm:mr-1 sm:mt-3" />
          </div>

          {hasReasons && (
            <div className="mt-6">
              <h3 className="section-title">Why this result</h3>
              {res.reasoning ? (
                <p className="mt-1.5 whitespace-pre-line">{res.reasoning}</p>
              ) : (
                <ul className="mt-1.5 list-disc space-y-1 pl-5 marker:text-muted">
                  {res.reasons.map((reason, index) => (
                    <li key={`${index}-${reason}`}>{reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="mt-6">
            <h3 className="section-title mb-2">Your checklist</h3>
            <ComplianceChecklist
              systemId={Number(systemId || 0)}
              riskLevel={meta.level}
              items={items}
              checked={ticks}
              onToggle={toggleTick}
            />
          </div>

          <p className="meta mt-5">A first read based on your answers, not legal advice.</p>
        </section>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={changeAnswers} className="btn-secondary">
            Change answers
          </button>
          <CopyButton
            text={buildClassificationReport(res)}
            label="Copy report"
            copiedLabel="Copied"
            successMessage="Report copied"
          />
        </div>

        <details className="group mt-8 border-t border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
            <span className="section-title">{reference.summary}</span>
            <ChevronDown
              className="h-4 w-4 flex-none text-muted transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <p className="pb-3 text-muted">{reference.description}</p>
          <ul>
            {reference.obligations.map((obligation) => (
              <li key={obligation.text} className="rule-row items-start">
                <span className="min-w-0 flex-1">{obligation.text}</span>
                {obligation.article && (
                  <span className="meta flex-none whitespace-nowrap pt-0.5">{obligation.article}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      </>
    )
  }

  return (
    <div className="max-w-2xl">
      <PageHeader
        crumbs={crumbs}
        title="Assess an AI system"
        subtitle={result ? undefined : 'Plain questions, no legal jargon. You can change your answers later.'}
      />
      {result ? renderResult(result) : renderStep(current)}
      {!result && <ClassificationExtras />}
    </div>
  )
}
