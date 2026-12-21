import { useEffect, useRef, useState } from 'react'

import samples from '../data/landing_samples.gen.json'
import { OUTCOME_LABELS, SUBJECT_LABELS } from '../labels'
import { AnswerBox } from './AnswerBox'
import { buttonClass } from './buttonStyles'
import { HelmIcon } from './icons/FeatureIcons'

// The question is an official one, word for word from the export; the answer to it and what the
// Lotsen-Check says are a made-up example. Nothing is sent: no check runs here.
const QUESTION = samples.questions[0]
const ANSWER = 'Wenn die Peilung zum anderen Schiff gleich bleibt.'
const NAMED = 'Die Peilung bleibt gleich'
const MISSING = 'Die Fahrzeuge nähern sich einander'

// One step per typed letter, then the official answer, the check at work and its suggestion.
const OFFICIAL = ANSWER.length + 1
const CHECKING = ANSWER.length + 2
const SUGGESTION = ANSWER.length + 3

function delayBefore(step: number) {
  if (step === 1) return 500
  if (step <= ANSWER.length) return 40
  return step === OFFICIAL ? 500 : 1300
}

// Plays once, when the card comes into view; a card that isn't displayed never does. Where
// IntersectionObserver is missing it plays right away.
function usePlayOnceInView() {
  const ref = useRef<HTMLElement>(null)
  const [playing, setPlaying] = useState(() => typeof IntersectionObserver === 'undefined')
  const [step, setStep] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setPlaying(true)
        observer.disconnect()
      },
      { threshold: 0.4 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!playing || step >= SUGGESTION) return
    const timer = setTimeout(() => setStep(step + 1), delayBefore(step + 1))
    return () => clearTimeout(timer)
  }, [playing, step])

  return { ref, step, replay: () => setStep(0) }
}

// How an answer and its Lotsen-Check look (the landing page): an example answer types itself, then
// the official one and the suggestion appear. Everything is laid out from the start and only faded
// in, so nothing jumps and a screen reader reads the finished example; with reduced motion it
// shows finished (the motion-reduce classes). `onTry` adds the button that leads to a question of
// the visitor's own.
export function LotseDemo({ onTry }: { onTry?: () => void }) {
  const { ref, step, replay } = usePlayOnceInView()
  const shownFrom = (from: number) =>
    `transition-opacity duration-500 motion-reduce:opacity-100 motion-reduce:transition-none ${step >= from ? 'opacity-100' : 'opacity-0'}`

  return (
    <article
      ref={ref}
      aria-label="Beispiel für den Lotsen-Check"
      className="flex flex-col gap-4 rounded-tile bg-surface p-5 text-left text-ink sm:p-6"
    >
      <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">
        Beispiel · {SUBJECT_LABELS[QUESTION.subject]} · Nr. {QUESTION.number}
      </p>
      <p className="font-serif text-lg leading-snug text-ink">{QUESTION.question_text}</p>

      <AnswerBox variant="own" title="Beispielantwort" headingLevel="none">
        <p className="text-ink-soft">
          {ANSWER.slice(0, step)}
          <span className="opacity-0 motion-reduce:opacity-100">{ANSWER.slice(step)}</span>
        </p>
      </AnswerBox>

      <div className={shownFrom(OFFICIAL)}>
        <AnswerBox variant="official" title="Amtliche Antwort" headingLevel="none">
          <p>{QUESTION.answer_text}</p>
        </AnswerBox>
      </div>

      <div className="grid">
        <p
          aria-hidden="true"
          className={`col-start-1 row-start-1 flex items-center gap-3 self-start rounded-tile border border-dashed border-accent px-3 py-2 text-sm transition-opacity duration-300 motion-reduce:hidden ${step === CHECKING ? 'opacity-100' : 'opacity-0'}`}
        >
          <HelmIcon className="size-6 shrink-0 text-accent" />
          Lotse prüft…
        </p>
        <div
          className={`col-start-1 row-start-1 flex flex-col gap-1 rounded-tile border-l-4 border-accent px-3 py-2 text-sm text-ink-soft delay-300 ${shownFrom(SUGGESTION)}`}
        >
          <p className="font-mono text-xs tracking-wide text-accent-strong uppercase">
            Lotsen-Vorschlag: {OUTCOME_LABELS.teilweise_richtig}
          </p>
          <p>
            <span className="text-ink">Genannt:</span> {NAMED}
          </p>
          <p>
            <span className="text-ink">Fehlt noch:</span> {MISSING}
          </p>
          <p className="mt-1 text-xs">
            Nur ein Vorschlag der KI – du bewertest selbst. Den Lotsen-Check gibt es mit Konto.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {onTry ? (
          <button type="button" className={buttonClass('primary')} onClick={onTry}>
            Selbst probieren
          </button>
        ) : null}
        <button
          type="button"
          className={`${buttonClass('tertiary')} motion-reduce:hidden ${step >= SUGGESTION ? '' : 'invisible'}`}
          onClick={replay}
        >
          Noch einmal abspielen
        </button>
      </div>
    </article>
  )
}
