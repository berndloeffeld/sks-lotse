import { describe, expect, it } from 'vitest'

import { examQuestion, makeExam } from '../test/fixtures'
import { examReview, needsOwnLook } from './examReview'

describe('needsOwnLook', () => {
  it('passes only a sure "richtig"', () => {
    expect(needsOwnLook(examQuestion(1, { ai_outcome: 'richtig', ai_sicher: true }))).toBe(false)
    expect(needsOwnLook(examQuestion(1, { ai_outcome: 'richtig', ai_sicher: false }))).toBe(true)
    expect(needsOwnLook(examQuestion(1, { ai_outcome: 'teilweise_richtig', ai_sicher: true }))).toBe(true)
    expect(needsOwnLook(examQuestion(1, { ai_outcome: 'falsch', ai_sicher: true }))).toBe(true)
    expect(needsOwnLook(examQuestion(1))).toBe(true)
  })
})

describe('examReview', () => {
  const questions = [
    examQuestion(1, { ai_outcome: 'richtig', ai_sicher: true }),
    examQuestion(2, { ai_outcome: 'falsch', ai_sicher: true }),
    examQuestion(3, { ai_outcome: 'richtig', ai_sicher: true, outcome: 'richtig' }),
    examQuestion(4, { ai_outcome: 'richtig', ai_sicher: true }),
  ]

  it('without a finished check queues every ungraded question', () => {
    const review = examReview(makeExam({ questions, ai_check_status: 'running' }), new Set())
    expect(review.queue.map((q) => q.position)).toEqual([1, 2, 4])
    expect(review.acceptable).toEqual([])
  })

  it('after the check queues what needs a look and leaves the sure ones to accept', () => {
    const review = examReview(makeExam({ questions, ai_check_status: 'done' }), new Set())
    expect(review.queue.map((q) => q.position)).toEqual([2])
    expect(review.acceptable.map((q) => q.position)).toEqual([1, 4])
  })

  it('queues a sure one the learner wants to grade themself', () => {
    const review = examReview(makeExam({ questions, ai_check_status: 'done' }), new Set([4]))
    expect(review.queue.map((q) => q.position)).toEqual([2, 4])
    expect(review.acceptable.map((q) => q.position)).toEqual([1])
  })
})
