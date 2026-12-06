import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  Code2,
  Database,
  Fingerprint,
  History,
  KeyRound,
  MessageCircleQuestion,
  Plus,
  ShieldCheck,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import clsx from 'clsx'
import { Logo } from '../components/ui'
import ThemeToggle from '../components/ThemeToggle'
import ProductPreview from '../components/landing/ProductPreview'
import RiskCheck from '../components/landing/RiskCheck'
import { RISK, type RiskLevel } from '../utils/risk'

/*
 * Product website for signed-out visitors at "/". Every claim here has to be
 * true of this codebase: check the backend before adding or changing one.
 */

const GITHUB_URL = 'https://github.com/SdSarthak/AegisAI'

/** Navy band (hero, closing call to action, footer) with a focus ring that shows on navy. */
const NAVY = 'bg-sidebar text-sidebar-ink [&_:focus-visible]:outline-sidebar-accent'
const NAVY_PRIMARY = 'btn-primary h-11 px-5 text-[0.9375rem]'
const NAVY_OUTLINE =
  'btn h-11 border-sidebar-ink/30 bg-transparent px-5 text-[0.9375rem] text-sidebar-ink hover:bg-sidebar-ink/10'
const NAVY_LINK = 'text-sidebar-ink/85 underline-offset-[3px] hover:text-sidebar-ink hover:underline'

const NAV = [
  { href: '#how-it-works', label: 'Product' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#security', label: 'Security' },
]

const STEPS = [
  {
    title: 'List your AI systems',
    body: 'Add each one with a few lines on what it does and where it’s used.',
  },
  {
    title: 'Answer the questions',
    body: 'Yes-or-no questions about what the system does and who it affects. AegisAI sorts it into a risk tier and shows its reasons.',
  },
  {
    title: 'See what you owe',
    body: 'Every obligation that applies is listed in plain words, with the article it comes from.',
  },
  {
    title: 'Draft the paperwork',
    body: 'Technical documentation, a risk assessment and the declaration of conformity, drafted from what you’ve told AegisAI. Review, edit and download them.',
  },
]

interface Point {
  icon: LucideIcon
  title: string
  body: string
}

const FEATURES: Point[] = [
  {
    icon: ShieldCheck,
    title: 'Prompt guard',
    body: 'Checks prompts for injection before they reach your model, then lets them through, cleans them up or blocks them. Call the API, or run the open-source Python package in your own code.',
  },
  {
    icon: MessageCircleQuestion,
    title: 'Ask the regulation',
    body: 'Upload the regulation PDFs you work with and ask questions in plain words. Answers cite the file, and the article when there is one.',
  },
  {
    icon: History,
    title: 'Audit trail',
    body: 'Guard decisions and questions are logged, and changes to a system’s description and status are kept with who made them and when.',
  },
  {
    icon: Webhook,
    title: 'Block alerts',
    body: 'When the guard blocks a prompt you get a notification, plus a webhook to your own endpoint, signed with your secret, if you set one up.',
  },
]

const DATA_POINTS: Point[] = [
  {
    icon: Database,
    title: 'A search index per account',
    body: 'The regulation assistant keeps a separate search index for each account, and won’t load one whose signature doesn’t match.',
  },
  {
    icon: Fingerprint,
    title: 'Prompts logged as hashes',
    body: 'The guard logs a SHA-256 hash of each prompt, not the full text. When it flags one, the log also keeps the short phrase that matched, so you can see why. Questions to the assistant are logged as hashes too.',
  },
  {
    icon: Code2,
    title: 'Code your team can read',
    body: 'The whole platform is open source under AGPL-3.0, so your security review can start today.',
  },
  {
    icon: KeyRound,
    title: 'Passwords handled with care',
    body: 'Passwords are stored only as bcrypt hashes, and repeated sign-in attempts are rate-limited.',
  },
]

/** In date order, so the answer reads as a timeline. */
const DEADLINES: { level: RiskLevel; label: string }[] = [
  { level: 'unacceptable', label: 'Prohibited practices' },
  { level: 'limited', label: 'Transparency duties' },
  { level: 'high', label: 'High-risk duties' },
]

const FAQS: { question: string; answer: ReactNode; open?: boolean }[] = [
  {
    question: 'Is this legal advice?',
    answer:
      'No. AegisAI gives you a structured first assessment and drafts. For high-risk systems, have your legal team or an auditor review the final documents.',
    open: true,
  },
  {
    question: 'What counts as an AI system?',
    answer:
      'Roughly, software that works out from its input how to produce predictions, content, recommendations or decisions. If you’re unsure about one, add it and answer the questions. If none of them apply, it comes out as minimal risk and stays on your list.',
  },
  {
    question: 'When do the rules apply?',
    answer: <Deadlines />,
  },
  {
    question: 'Can we move to self-hosting later?',
    answer:
      'Yes. Export your list of systems as CSV, import it into your own install through the API and run the assessments there. Document drafts download as files you can keep.',
  },
]

export default function Landing() {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-ink"
      >
        Skip to content
      </a>

      <div className={NAVY}>
        <header className="mx-auto flex max-w-page flex-wrap items-center gap-x-8 gap-y-1 px-5 py-4 sm:px-8">
          <Link to="/" className="text-sidebar-ink">
            <Logo markClassName="h-7 w-7 text-[0.9375rem] text-sidebar-accent" />
          </Link>
          <nav aria-label="Main" className="order-last w-full lg:order-none lg:w-auto">
            <ul role="list" className="flex gap-6 text-[0.9375rem]">
              {NAV.map((item) => (
                <li key={item.href}>
                  <a href={item.href} className={clsx('inline-block py-1.5', NAVY_LINK)}>
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <ThemeToggle className="text-sidebar-muted hover:bg-sidebar-ink/10 hover:text-sidebar-ink" />
            <Link to="/login" className={clsx('rounded-md px-2.5 py-1.5 text-[0.9375rem]', NAVY_LINK)}>
              Sign in
            </Link>
            <Link to="/register" className="btn-primary ml-1 hidden sm:inline-flex">
              Create a free account
            </Link>
          </div>
        </header>
      </div>

      <main id="main" tabIndex={-1} className="focus:outline-none">
        <section aria-labelledby="hero-title" className={NAVY}>
          <div className="mx-auto grid max-w-page gap-10 px-5 pt-8 sm:px-8 sm:pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:gap-14 lg:pt-16 xl:grid-cols-[minmax(0,1fr)_minmax(0,31rem)]">
            <div className="lg:pb-28">
              <h1
                id="hero-title"
                className="display max-w-[16ch] text-[2.125rem] leading-[1.06] !text-sidebar-ink sm:text-[2.875rem] lg:text-[3.25rem]"
              >
                Get every AI system you run ready for the EU AI Act.
              </h1>
              <p className="mt-5 max-w-[52ch] text-[1.0625rem] leading-relaxed text-sidebar-ink/90">
                Answer yes-or-no questions about each system. AegisAI works out its risk tier, lists what the law
                asks of you, and drafts the paperwork, from technical documentation to the declaration of conformity.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link to="/register" className={NAVY_PRIMARY}>
                  Create a free account
                </Link>
                <a href="#try" className={NAVY_OUTLINE}>
                  Try a quick risk check
                </a>
              </div>
              <p className="mt-4 text-sm text-sidebar-muted">Free to use. Open source under AGPL-3.0.</p>
            </div>
            {/* Hangs 7rem below the navy; the spacer after this section makes room for it. */}
            <div className="relative z-10 -mb-28 w-full max-w-2xl lg:max-w-none lg:self-end">
              <ProductPreview />
            </div>
          </div>
        </section>
        <div aria-hidden="true" className="h-28" />

        <Section
          id="how-it-works"
          title="How it works"
          lede="From a list of systems to paperwork you can review and hand over, in four steps."
          ruled={false}
        >
          <ol role="list" className="grid gap-x-10 sm:grid-cols-2">
            {STEPS.map((step, i) => (
              <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3 border-t border-line py-5">
                <span className="display text-[1.375rem] leading-7">{i + 1}</span>
                <div>
                  <h3 className="font-medium text-ink">{step.title}</h3>
                  <p className="mt-1 text-[0.9375rem] text-muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </Section>

        <Section
          id="try"
          title="Try it on one of your systems"
          lede="Pick the closest match for a first read. The full assessment asks about your actual system."
        >
          <RiskCheck />
        </Section>

        <Section id="features" title="Beyond the paperwork" lede="The same account covers the AI you run day to day.">
          <PointGrid points={FEATURES} />
        </Section>

        <Section
          id="pricing"
          title="Pricing"
          lede="Free, whether you use it in the browser or run it on your own servers."
        >
          <div className="sheet grid overflow-hidden sm:grid-cols-2">
            <Plan
              name="Hosted"
              summary="Sign up and use it in the browser."
              action={
                <Link to="/register" className="btn-primary">
                  Create a free account
                </Link>
              }
              items={[
                'Risk tiers, obligations and document drafts',
                'Prompt guard and the regulation assistant',
                'Export your list of systems as CSV',
              ]}
            />
            <Plan
              name="Self-hosted"
              summary="Open source under AGPL-3.0. Run it on your own servers."
              action={
                <a href={GITHUB_URL} className="btn-secondary">
                  View on GitHub
                </a>
              }
              items={[
                'Runs with Docker Compose',
                'Any OpenAI-compatible model, or local models through Ollama',
                'Every line of code open to review',
              ]}
              className="border-t border-line sm:border-l sm:border-t-0"
            />
          </div>
        </Section>

        <Section
          id="security"
          title="What happens to your data"
          lede="Compliance software should be easy to check. Here’s how AegisAI treats what you give it."
        >
          <PointGrid points={DATA_POINTS} />
        </Section>

        <Section id="faq" title="Questions people ask first">
          <div className="border-b border-line">
            {FAQS.map((item) => (
              <details key={item.question} open={item.open} className="group border-t border-line">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium text-ink [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <Plus
                    className="h-4 w-4 flex-none text-muted group-open:rotate-45 motion-safe:transition-transform"
                    aria-hidden="true"
                  />
                </summary>
                <div className="max-w-[62ch] pb-5 text-[0.9375rem] text-muted">{item.answer}</div>
              </details>
            ))}
          </div>
        </Section>

        <section aria-labelledby="closing-title" className={NAVY}>
          <div className="mx-auto max-w-page px-5 pb-14 pt-16 sm:px-8 sm:pt-20">
            <h2
              id="closing-title"
              className="display max-w-[20ch] text-[1.75rem] leading-tight !text-sidebar-ink sm:text-[2.125rem]"
            >
              Start with one system and see where it stands.
            </h2>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link to="/register" className={NAVY_PRIMARY}>
                Create a free account
              </Link>
              <a href={GITHUB_URL} className={NAVY_OUTLINE}>
                View on GitHub
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={NAVY}>
        <div className="mx-auto max-w-page px-5 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-sidebar-ink/15 py-5 text-[0.8125rem] text-sidebar-muted">
            <p>© {new Date().getFullYear()} AegisAI. Open source under AGPL-3.0.</p>
            <ul role="list" className="flex gap-5">
              <li>
                <Link to="/login" className={NAVY_LINK}>
                  Sign in
                </Link>
              </li>
              <li>
                <a href={GITHUB_URL} className={NAVY_LINK}>
                  GitHub
                </a>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  )
}

/** A page section: title and lede on the left, content on the right from lg up. */
function Section({
  id,
  title,
  lede,
  ruled = true,
  children,
}: {
  id: string
  title: string
  lede?: string
  /** Rule above the section. Off for the first one, which sits under the preview. */
  ruled?: boolean
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={clsx('scroll-mt-6', ruled && 'border-t border-line')}>
      <div className="mx-auto grid max-w-page gap-x-10 gap-y-7 px-5 py-14 sm:px-8 sm:py-20 lg:grid-cols-12">
        <header className="lg:col-span-4">
          <h2 id={`${id}-title`} className="display text-[1.5rem] leading-tight sm:text-[1.75rem]">
            {title}
          </h2>
          {lede && <p className="mt-2.5 max-w-[44ch] text-muted">{lede}</p>}
        </header>
        <div className="min-w-0 lg:col-span-8">{children}</div>
      </div>
    </section>
  )
}

function PointGrid({ points }: { points: Point[] }) {
  return (
    <ul role="list" className="grid gap-x-10 sm:grid-cols-2">
      {points.map(({ icon: Icon, title, body }) => (
        <li key={title} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 border-t border-line py-5">
          <Icon className="mt-0.5 h-5 w-5 text-ink" strokeWidth={1.75} aria-hidden="true" />
          <div>
            <h3 className="font-medium text-ink">{title}</h3>
            <p className="mt-1 text-[0.9375rem] text-muted">{body}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function Plan({
  name,
  summary,
  action,
  items,
  className,
}: {
  name: string
  summary: string
  action: ReactNode
  items: string[]
  className?: string
}) {
  return (
    <div className={clsx('flex flex-col gap-4 p-5 sm:p-6', className)}>
      <div>
        <h3 className="text-[1.0625rem] font-semibold text-ink">{name}</h3>
        <p className="meta mt-1 sm:min-h-[2.75rem]">{summary}</p>
      </div>
      <p className="display text-[1.875rem] leading-none">Free</p>
      <div>{action}</div>
      <ul role="list" className="flex flex-col gap-2 border-t border-line pt-4">
        {items.map((item) => (
          <li key={item} className="flex gap-2.5 text-sm text-ink">
            <Check className="mt-0.5 h-4 w-4 flex-none text-muted" aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Deadlines() {
  return (
    <>
      <dl className="max-w-[34rem]">
        {DEADLINES.map(({ level, label }) => (
          <div key={level} className="flex flex-wrap justify-between gap-x-4 border-t border-line py-2 first:border-t-0">
            <dt className="text-ink">{label}</dt>
            <dd>{RISK[level].when}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3">High-risk AI built into products that are already regulated has until August 2028.</p>
    </>
  )
}
