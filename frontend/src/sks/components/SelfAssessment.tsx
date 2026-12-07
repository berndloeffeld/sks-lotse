import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { GradingOutcome } from '../api/types'
import { GRADING_OUTCOMES as OUTCOMES, OUTCOME_LABELS } from '../labels'
import { scrollBelowIntoView } from '../scroll'
import { AiAnswerCheck, LotseSuggestion } from './AiAnswerCheck'
import { ErrorMessage } from './Messages'
import { buttonClass } from './buttonStyles'

const NO_GRADE = 'Wähle zuerst, wie gut deine Antwort war.'

interface SelfAssessmentProps {
  // Radio group name, unique per page.
  name: string
  // Saves the chosen grade; rejects when that failed (then `saveErrorMessage` is shown).
  onSave: (outcome: GradingOutcome) => Promise<void>
  saveErrorMessage: string
  // The Lotsen-Check row (ADR-0031), when the question has a text answer to check against.
  // noAnswerHint overrides the default "write an answer first" hint (e.g. the exam review screen,
  // where the answer is already fixed and can't be written here).
  aiCheck: { questionId: number; answer: string; noAnswerHint?: string } | null
  // Practice lays the radios out in a row under the answers, the exam as a column.
  layout: 'row' | 'column'
  // A suggestion the Lotse already made (the check of a whole exam, ADR-0072): shown instead of the
  // check button and preselected, so Enter confirms it — still the learner's choice.
  suggestion?: StoredSuggestion | null
}

export interface StoredSuggestion {
  outcome: GradingOutcome
  sicher: boolean | null
  feedback: string | null
  richtigGenannt: string[]
  fehlt: string[]
}

// Richtig / Teilweise richtig / Falsch for one question, then "Weiter" — shared by practice and
// the exam's self-assessment (ADR-0023/0029). Rendered once per question (the parent keys it), so
// each question starts unselected.
//
// Keyboard: on mount focus goes to the group *before* the options, so Tab lands on "Richtig" and
// keeps cycling through the radios and the Lotse button without selecting anything; Enter on an
// option saves it. The view scrolls until "Weiter" clears the fold, since the answers above can
// already fill a short viewport.
export function SelfAssessment({ name, onSave, saveErrorMessage, aiCheck, layout, suggestion }: SelfAssessmentProps) {
  const [outcome, setOutcome] = useState<GradingOutcome | null>(suggestion?.outcome ?? null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const groupRef = useRef<HTMLFieldSetElement>(null)
  const askRef = useRef<HTMLButtonElement>(null)
  const radioRefs = useRef<(HTMLInputElement | null)[]>([])
  const continueRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    scrollBelowIntoView(continueRef.current)
    const preselected = suggestion ? radioRefs.current[OUTCOMES.indexOf(suggestion.outcome)] : null
    ;(preselected ?? groupRef.current)?.focus({ preventScroll: true })
    // Only on mount: the parent keys this per question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tab cycles through the grade radios and, when usable, the Lotse button (focus only, no selection).
  function cycleFocus(from: HTMLElement, backwards: boolean) {
    const stops = [...radioRefs.current, askRef.current].filter(
      (el): el is HTMLInputElement | HTMLButtonElement => el !== null && !el.disabled,
    )
    const at = stops.indexOf(from as HTMLInputElement | HTMLButtonElement)
    stops[(at + (backwards ? stops.length - 1 : 1)) % stops.length]?.focus()
  }

  // The AI check only *suggests*: preselect its grade and put focus on it, so Enter confirms
  // and Tab keeps cycling through the radios like in the manual loop. Its suggestion box can
  // push "Weiter" further down than the first scroll reached, so scroll again.
  function suggestOutcome(suggested: GradingOutcome) {
    flushSync(() => {
      setOutcome(suggested)
      setError(null)
    })
    radioRefs.current[OUTCOMES.indexOf(suggested)]?.focus({ preventScroll: true })
    scrollBelowIntoView(continueRef.current)
  }

  // `chosen` lets Enter on a radio save the grade it just selected, before state has caught up.
  // "Weiter" stays clickable without a grade and says what is missing (the app's one pattern for a
  // missing step); only a save in progress locks it.
  async function save(chosen: GradingOutcome | null) {
    if (isSaving) return
    if (!chosen) {
      setError(NO_GRADE)
      return
    }
    setIsSaving(true)
    setError(null)
    try {
      await onSave(chosen)
    } catch {
      setError(saveErrorMessage)
    } finally {
      setIsSaving(false)
    }
  }

  const row = layout === 'row'
  return (
    <>
      <fieldset
        ref={groupRef}
        tabIndex={-1}
        className={
          row ? 'flex flex-wrap items-center gap-x-5 gap-y-1 outline-none' : 'flex flex-col gap-2 outline-none'
        }
        disabled={isSaving}
      >
        <legend className={row ? 'mb-1 text-sm text-ink-soft' : 'mb-2 text-sm text-ink-soft'}>
          Wie gut war deine Antwort?
        </legend>
        {OUTCOMES.map((o, i) => (
          <label
            key={o}
            className={row ? 'flex items-center gap-2 text-sm text-ink' : 'flex items-center gap-2 text-ink'}
          >
            <input
              ref={(el) => {
                radioRefs.current[i] = el
              }}
              type="radio"
              name={name}
              value={o}
              checked={outcome === o}
              onChange={() => {
                setOutcome(o)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Tab') {
                  event.preventDefault()
                  cycleFocus(event.currentTarget, event.shiftKey)
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  // Enter selects the focused option and moves straight on.
                  setOutcome(o)
                  void save(o)
                }
              }}
              className="accent-primary"
            />
            {OUTCOME_LABELS[o]}
          </label>
        ))}
      </fieldset>

      {suggestion ? (
        <LotseSuggestion
          outcome={suggestion.outcome}
          sicher={suggestion.sicher}
          feedback={suggestion.feedback}
          richtigGenannt={suggestion.richtigGenannt}
          fehlt={suggestion.fehlt}
          footer="Nur ein Vorschlag – du bestätigst die Bewertung selbst (Enter übernimmt ihn)."
        />
      ) : aiCheck ? (
        <AiAnswerCheck
          questionId={aiCheck.questionId}
          answer={aiCheck.answer}
          noAnswerHint={aiCheck.noAnswerHint}
          onSuggest={suggestOutcome}
          buttonRef={askRef}
          onButtonKeyDown={(event) => {
            if (event.key === 'Tab') {
              event.preventDefault()
              cycleFocus(event.currentTarget, event.shiftKey)
            }
          }}
        />
      ) : null}

      <ErrorMessage>{error}</ErrorMessage>

      <button
        ref={continueRef}
        type="button"
        className={buttonClass('primary')}
        disabled={isSaving}
        onClick={() => void save(outcome)}
      >
        {isSaving ? 'Wird gespeichert…' : 'Weiter'}
      </button>
    </>
  )
}
