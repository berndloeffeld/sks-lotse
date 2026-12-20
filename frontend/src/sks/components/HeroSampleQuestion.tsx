import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'

import { trackEvent, trackLandingClick, trackSignupClick } from '../analytics'
import type { GradingOutcome } from '../api/types'
import samples from '../data/landing_samples.gen.json'
import { GRADING_OUTCOMES, OUTCOME_LABELS, SUBJECT_LABELS } from '../labels'
import { OfficialAnswerBox, OwnAnswer } from './AnswerBox'
import { buttonClass } from './buttonStyles'
import { formStyles } from './formStyles'
import { LotseDemo } from './LotseDemo'
import { SelfAssessment } from './SelfAssessment'

// A few official questions, copied word for word by backend/scripts/export_catalog.py, so the
// landing page needn't load the whole catalog for its hero.
const SAMPLES = samples.questions
// The first sample is the one LotseDemo answers, so trying starts with the next and gets to it last.
const FIRST = 1

const FEEDBACK: Record<GradingOutcome, string> = {
  richtig: 'Sitzt. Mit Konto fragt SKS Lotse sie wieder ab, kurz bevor du sie vergessen würdest.',
  teilweise_richtig: 'Fast. Mit Konto kommt diese Frage wieder, bis sie sitzt.',
  falsch: 'Kein Problem. Mit Konto kommt diese Frage wieder, bis sie sitzt.',
}

// The end of the round: how it went, what an account adds to that, and the way on without one.
function RoundResult({ outcomes, guest }: { outcomes: GradingOutcome[]; guest: boolean }) {
  return (
    <>
      <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">Dein Ergebnis</p>
      <p className="font-serif text-lg leading-snug text-ink">
        {outcomes.length} Fragen geschafft, aus jedem Fach eine.
      </p>
      <dl className="flex flex-col gap-1 text-sm">
        {GRADING_OUTCOMES.map((outcome) => (
          <div key={outcome} className="flex justify-between border-b border-border py-1">
            <dt>{OUTCOME_LABELS[outcome]}</dt>
            <dd className="font-mono">{outcomes.filter((o) => o === outcome).length}</dd>
          </div>
        ))}
      </dl>
      {guest ? (
        <>
          <p className="text-sm text-ink">
            Diese Runde wird nicht gespeichert. Mit Konto merkt sich SKS Lotse, was du schon kannst, und fragt den Rest
            rechtzeitig wieder ab.
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <a href="#anmelden" onClick={() => trackSignupClick('landing_sample')} className={buttonClass('primary')}>
              Kostenloses Konto anlegen
            </a>
            <Link to="/learn" onClick={() => trackLandingClick('sample_learn')} className={buttonClass('tertiary')}>
              Ohne Anmeldung weiterüben
            </Link>
          </div>
        </>
      ) : (
        <Link to="/learn" className={`${buttonClass('primary')} self-start`}>
          Weiter lernen
        </Link>
      )}
    </>
  )
}

type Phase = 'answer' | 'assess' | 'done' | GradingOutcome

// The landing page's hero: a short round of official questions to try, one per subject, the way "Lernen nach Thema" works for
// guests (ADR-0054): write, compare with the official answer, grade yourself; the round ends with
// its result and what comes next. Nothing is saved or sent. `guest` counts the steps
// (landing_sample_revealed/_graded/_round_completed, ADR-0030) and invites to sign up. It always
// starts with the same sample, so the prerendered page and the hydrated one agree.
//
// On a phone the question stands there right away, its answer field only on request: one tap shows
// the solution. From `lg` on the card first plays LotseDemo, and "Selbst probieren"
// (landing_demo_tried) turns it into the question, with the field. CSS alone tells the two apart,
// so the prerendered page fits both.
export function HeroSampleQuestion({ guest }: { guest: boolean }) {
  const [outcomes, setOutcomes] = useState<GradingOutcome[]>([])
  const [phase, setPhase] = useState<Phase>('answer')
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [writing, setWriting] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const styles = formStyles('light')
  const cardRef = useRef<HTMLElement>(null)
  // The question on show: the next one only once "Nächste Frage" has left the graded one.
  const graded = phase === 'answer' || phase === 'assess' ? 0 : 1
  const position = outcomes.length - graded
  const sample = SAMPLES[(FIRST + position) % SAMPLES.length]
  const isLast = position === SAMPLES.length - 1

  function tryIt() {
    flushSync(() => setTried(true))
    noteRef.current?.focus({ preventScroll: true })
    if (guest) trackEvent('landing_demo_tried')
  }

  function write() {
    flushSync(() => setWriting(true))
    noteRef.current?.focus({ preventScroll: true })
  }

  function reveal() {
    setTried(true)
    setPhase('assess')
    if (guest) trackEvent('landing_sample_revealed')
  }

  function grade(outcome: GradingOutcome) {
    setOutcomes([...outcomes, outcome])
    setPhase(outcome)
    if (guest) trackEvent('landing_sample_graded', { outcome })
    return Promise.resolve()
  }

  // The button just pressed is gone afterwards: focus goes to the card, whose top may have been
  // scrolled away.
  function goTo(nextPhase: Phase) {
    flushSync(() => {
      setPhase(nextPhase)
      setNote('')
    })
    cardRef.current?.focus({ preventScroll: true })
    cardRef.current?.scrollIntoView({ block: 'nearest' })
  }

  function finish() {
    goTo('done')
    if (guest) trackEvent('landing_sample_round_completed')
  }

  return (
    <>
      {tried ? null : (
        <div className="hidden lg:block">
          <LotseDemo onTry={tryIt} />
        </div>
      )}
      {/* Named by aria-label, not by the question: as a heading it would lead the page's outline,
        ahead of what the page is about. */}
      <article
        ref={cardRef}
        tabIndex={-1}
        aria-label="Beispielfrage"
        className={`${tried ? '' : 'lg:hidden'} flex scroll-mt-20 flex-col gap-4 rounded-tile bg-surface p-5 text-left text-ink outline-none sm:p-6`}
      >
        {phase === 'done' ? (
          <RoundResult outcomes={outcomes} guest={guest} />
        ) : (
          <>
            <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">
              Frage {position + 1} von {SAMPLES.length} · {SUBJECT_LABELS[sample.subject]} · Nr.{' '}
              {sample.number}
            </p>
            <p className="font-serif text-lg leading-snug text-ink">{sample.question_text}</p>

            {phase === 'answer' ? (
              <>
                <div className={writing ? '' : 'hidden lg:block'}>
                  <label className={styles.label}>
                    Deine Antwort
                    <textarea
                      ref={noteRef}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      rows={3}
                      className={styles.input}
                    />
                  </label>
                </div>
                {writing ? null : <p className="text-sm text-ink-soft lg:hidden">Überleg kurz, dann vergleiche.</p>}
                <button type="button" className={`${buttonClass('primary')} self-start`} onClick={reveal}>
                  Lösung anzeigen
                </button>
                {writing ? null : (
                  <button type="button" className={`${buttonClass('tertiary')} self-start lg:hidden`} onClick={write}>
                    Antwort lieber aufschreiben
                  </button>
                )}
              </>
            ) : (
              <>
                {note.trim() ? <OwnAnswer text={note} /> : null}
                <OfficialAnswerBox text={sample.answer_text} images={[]} />
                {phase === 'assess' ? (
                  <SelfAssessment
                    key={position}
                    name="beispielfrage-bewertung"
                    layout="row"
                    onSave={grade}
                    saveErrorMessage="Die Bewertung konnte nicht übernommen werden."
                    aiCheck={null}
                  />
                ) : (
                  <>
                    <p role="status" className="text-sm text-ink">
                      {FEEDBACK[phase]}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                      <button
                        type="button"
                        className={buttonClass('primary')}
                        onClick={isLast ? finish : () => goTo('answer')}
                      >
                        {isLast ? 'Ergebnis ansehen' : 'Nächste Frage'}
                      </button>
                      <Link
                        to={`/learn/${sample.subject}/${sample.topic}`}
                        onClick={guest ? () => trackLandingClick('sample_topic') : undefined}
                        className={buttonClass('tertiary')}
                      >
                        Alle Fragen zu „{sample.topic_name}“
                      </Link>
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}
      </article>
    </>
  )
}
