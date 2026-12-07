import { useEffect, useState } from 'react'

import { trackEvent } from '../analytics'
import { apiClient } from '../api/client'
import type { Exam, ExamQuestion, GradingOutcome } from '../api/types'
import { examReview } from '../examReview'
import { useAsyncAction } from '../hooks/useAsyncAction'
import { useCheckLimits } from '../hooks/useCheckLimits'
import { SUBJECT_GROUP_LABELS } from '../labels'
import { lotseErrorMessage } from '../lotseErrorMessage'
import { useAuthStore } from '../store/authStore'
import { OfficialAnswerBox, OwnAnswer } from './AnswerBox'
import { buttonClass } from './buttonStyles'
import { LotseCheckButton } from './LotseCheckButton'
import { ErrorMessage } from './Messages'
import { QuestionImages } from './QuestionImages'
import { RichText } from './RichText'
import { SelfAssessment } from './SelfAssessment'

// How often a running exam check is looked at; 30 answers take a minute or two.
export const CHECK_POLL_MS = 2000

function trackCompletion(exam: Exam) {
  if (exam.status === 'completed') trackEvent('exam_completed', { result: exam.result ?? 'unknown' })
}

// "Ganze Prüfung vom Lotsen bewerten lassen" (ADR-0072): one paid run over every answer; after it
// the learner only looks at what isn't clearly right. Offered until the run succeeded.
function ExamCheckOffer({ exam, onChange }: { exam: Exam; onChange: (exam: Exam) => void }) {
  const { examCheckTokens } = useCheckLimits()
  const refreshUser = useAuthStore((s) => s.refreshUser)
  const { run, isPending, error } = useAsyncAction()

  function start() {
    return run(async () => {
      const updated = await apiClient.post<Exam>(`/exams/${exam.id}/ai-check`)
      trackEvent('exam_ai_check_used')
      void refreshUser()
      onChange(updated)
    }, lotseErrorMessage)
  }

  return (
    <section className="flex flex-col gap-2 rounded-tile border border-border bg-surface-alt px-3 py-3">
      {exam.ai_check_status === 'failed' ? (
        <p className="text-sm text-ink">
          Der Lotse konnte deine Prüfung gerade nicht prüfen. Deine Tokens hast du zurück – versuch es noch einmal oder
          bewerte dich selbst.
        </p>
      ) : (
        <p className="text-sm text-ink-soft">
          Der Lotse prüft alle Antworten auf einmal. Danach siehst du nur die, die er nicht sicher als richtig bewertet;
          den Rest übernimmst du mit einem Klick.
        </p>
      )}
      <LotseCheckButton
        noticeId={`exam-check-notice-${exam.id}`}
        cost={examCheckTokens}
        label="Ganze Prüfung vom Lotsen bewerten lassen"
        pitch="Alle Antworten auf einmal"
        isChecking={isPending}
        blockedHint={exam.answered_count === 0 ? 'Du hast keine Frage beantwortet' : null}
        onCheck={() => void start()}
      />
      <ErrorMessage>{error}</ErrorMessage>
    </section>
  )
}

// While the run is in the background: re-read the exam until it's no longer "running".
function ExamCheckRunning({ exam, onChange }: { exam: Exam; onChange: (exam: Exam) => void }) {
  const refreshUser = useAuthStore((s) => s.refreshUser)
  useEffect(() => {
    const timer = window.setInterval(() => {
      apiClient
        .get<Exam>(`/exams/${exam.id}`)
        .then((next) => {
          if (next.ai_check_status === 'running') return
          // A refund for answers it couldn't check shows in the balance.
          void refreshUser()
          onChange(next)
        })
        .catch(() => undefined) // the next tick tries again
    }, CHECK_POLL_MS)
    return () => window.clearInterval(timer)
  }, [exam.id, onChange, refreshUser])

  return (
    <section role="status" className="flex flex-col gap-2 py-6">
      <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">Lotse prüft …</p>
      <p className="text-ink">
        Der Lotse prüft deine {exam.answered_count} Antworten. Das dauert ein bis zwei Minuten – du kannst die Seite
        offen lassen oder später wiederkommen.
      </p>
    </section>
  )
}

// The answers the Lotse found "richtig" for sure: listed to look into, each can still be graded by
// hand, and the rest are taken over in one step — the learner's own confirmation (ADR-0031).
function AcceptSuggestions({
  exam,
  questions,
  onOwnLook,
  onChange,
}: {
  exam: Exam
  questions: ExamQuestion[]
  onOwnLook: (position: number) => void
  onChange: (exam: Exam) => void
}) {
  const { run, isPending, error } = useAsyncAction()

  function accept() {
    return run(async () => {
      const updated = await apiClient.put<Exam>(`/exams/${exam.id}/grades/accept-suggestions`, {
        positions: questions.map((q) => q.position),
      })
      trackCompletion(updated)
      onChange(updated)
    }, 'Die Bewertungen konnten nicht gespeichert werden.')
  }

  const count = questions.length
  return (
    <article className="flex flex-col gap-4">
      <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">Lotsen-Check · Rest übernehmen</p>
      <h2 className="font-serif text-lg text-ink">
        {count === 1 ? 'Eine Antwort' : `${count} Antworten`} hat der Lotse sicher als richtig bewertet
      </h2>
      <p className="text-sm text-ink-soft">
        Schau sie dir bei Bedarf an. Wenn du eine anders siehst, bewerte sie selbst – den Rest übernimmst du als
        „Richtig“.
      </p>
      <ul className="flex flex-col gap-2">
        {questions.map((q) => (
          <li key={q.position}>
            <details className="rounded-tile border border-border px-3 py-2">
              <summary className="cursor-pointer text-sm text-ink">
                Frage {q.position} · {SUBJECT_GROUP_LABELS[q.subject_group]}
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="font-serif text-base leading-snug whitespace-pre-line text-ink">
                  {q.question_text ? <RichText text={q.question_text} /> : null}
                </p>
                <OwnAnswer text={q.answer_text} headingLevel={3} />
                <OfficialAnswerBox
                  text={q.official_answer}
                  images={q.official_answer_images}
                  derivation={q.derivation}
                  headingLevel={3}
                />
                {q.ai_feedback ? <p className="text-sm text-ink-soft">Lotse: {q.ai_feedback}</p> : null}
                <button
                  type="button"
                  className={`${buttonClass('secondary')} self-start`}
                  onClick={() => onOwnLook(q.position)}
                >
                  Selbst bewerten
                </button>
              </div>
            </details>
          </li>
        ))}
      </ul>
      <ErrorMessage>{error}</ErrorMessage>
      <button type="button" className={buttonClass('primary')} disabled={isPending} onClick={() => void accept()}>
        {isPending ? 'Wird gespeichert…' : `${count === 1 ? 'Vorschlag' : `Alle ${count} Vorschläge`} übernehmen`}
      </button>
    </article>
  )
}

// The self-assessment phase: one question at a time, the learner's own answer next to the official
// one, until every question has an outcome. The grading controls (and their keyboard flow) are the
// same as when practising — SelfAssessment, keyed per question. Once the Lotse checked the whole
// exam (ADR-0072), only the answers that need a look come one by one, with its suggestion
// preselected; the rest are taken over at the end.
export function ExamGrading({ exam, onChange }: { exam: Exam; onChange: (exam: Exam) => void }) {
  const [ownLook, setOwnLook] = useState<ReadonlySet<number>>(new Set())
  if (exam.ai_check_status === 'running') return <ExamCheckRunning exam={exam} onChange={onChange} />

  const checked = exam.ai_check_status === 'done'
  const { queue, acceptable } = examReview(exam, ownLook)
  const question = queue[0]
  if (!question) {
    return acceptable.length > 0 ? (
      <AcceptSuggestions
        exam={exam}
        questions={acceptable}
        onOwnLook={(position) => setOwnLook((prev) => new Set(prev).add(position))}
        onChange={onChange}
      />
    ) : null
  }
  const { position } = question
  const graded = exam.questions.filter((q) => q.outcome !== null).length
  const anyGraded = graded > 0

  // Rejects when the grade couldn't be saved — SelfAssessment shows the error.
  async function save(chosen: GradingOutcome) {
    const updated = await apiClient.put<Exam>(`/exams/${exam.id}/questions/${position}/grade`, {
      outcome: chosen,
    })
    trackCompletion(updated)
    onChange(updated)
  }

  const progress = checked
    ? `Lotsen-Check: noch ${queue.length} ${queue.length === 1 ? 'Antwort' : 'Antworten'} anzusehen`
    : `Selbsteinschätzung: ${graded} von ${exam.question_count} bewertet`

  return (
    <article className="flex flex-col gap-4">
      {!checked && !anyGraded ? <ExamCheckOffer exam={exam} onChange={onChange} /> : null}
      <div className="relative flex items-center justify-between gap-4 border-b border-border pb-3">
        <p className="font-mono text-xs tracking-wide text-ink-soft uppercase">
          {exam.timed_out ? 'Die Zeit ist abgelaufen. ' : ''}
          {progress} · Frage {question.position} · {SUBJECT_GROUP_LABELS[question.subject_group]}
        </p>
      </div>
      <p className="font-serif text-base leading-snug whitespace-pre-line text-ink">
        {question.question_text ? <RichText text={question.question_text} /> : 'Diese Frage ist nicht mehr im Katalog.'}
      </p>
      <QuestionImages images={question.question_images} part="question" />
      <OwnAnswer text={question.answer_text} headingLevel={2} />
      <OfficialAnswerBox
        text={question.official_answer}
        images={question.official_answer_images}
        derivation={question.derivation}
        headingLevel={2}
      />
      <SelfAssessment
        key={question.position}
        name="exam-outcome"
        layout="column"
        onSave={save}
        saveErrorMessage="Die Bewertung konnte nicht gespeichert werden."
        suggestion={
          checked && question.ai_outcome
            ? {
                outcome: question.ai_outcome,
                sicher: question.ai_sicher,
                feedback: question.ai_feedback,
                richtigGenannt: question.ai_richtig_genannt,
                fehlt: question.ai_fehlt,
              }
            : null
        }
        aiCheck={
          !checked && question.official_answer && question.question_id !== null
            ? {
                questionId: question.question_id,
                answer: question.answer_text ?? '',
                noAnswerHint: 'Du hast diese Frage nicht beantwortet.',
              }
            : null
        }
      />
    </article>
  )
}
