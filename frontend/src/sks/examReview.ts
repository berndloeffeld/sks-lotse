import type { Exam, ExamQuestion } from './api/types'

// Which answers of a checked exam the learner looks at one by one (ADR-0072): everything the
// Lotse didn't find "richtig" for sure, everything it couldn't check, and what the learner chose
// to grade themself. The rest they take over in one confirmed step.
export function needsOwnLook(question: ExamQuestion): boolean {
  return question.ai_outcome !== 'richtig' || question.ai_sicher !== true
}

export interface ExamReview {
  // Ungraded questions to grade one by one, in exam order.
  queue: ExamQuestion[]
  // Ungraded questions whose "richtig" suggestion can be taken over in one step.
  acceptable: ExamQuestion[]
}

export function examReview(exam: Exam, ownLook: ReadonlySet<number>): ExamReview {
  const ungraded = exam.questions.filter((q) => q.outcome === null)
  if (exam.ai_check_status !== 'done') return { queue: ungraded, acceptable: [] }
  const queue = ungraded.filter((q) => needsOwnLook(q) || ownLook.has(q.position))
  return { queue, acceptable: ungraded.filter((q) => !queue.includes(q)) }
}
