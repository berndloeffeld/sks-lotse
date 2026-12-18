import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Question } from './api/types'
import { forgetAllSavedRuns, forgetSavedRun, loadSavedRun, saveRun, savedRunKey, type SavedRun } from './savedRun'

const question = (id: number): Question => ({
  id,
  subject: 'navigation',
  number: id,
  question_text: `Frage ${id}?`,
  answer_text: `Antwort ${id}.`,
  question_images: [],
  answer_images: [],
  derivation: [],
  topic: 'ankern',
})

const saved: SavedRun = {
  userId: 7,
  run: [question(1), question(2)],
  index: 1,
  phase: 'assess',
  note: 'Meine Antwort',
  tally: ['richtig'],
  newlyLearned: 1,
}

describe('savedRun', () => {
  afterEach(() => {
    window.sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('keeps a run in the tab and gives it back to the same learner', () => {
    saveRun('refresh', saved)

    expect(window.sessionStorage.getItem('sks-lotse:practice-run:refresh')).not.toBeNull()
    expect(loadSavedRun('refresh', 7)).toEqual(saved)
    expect(loadSavedRun('focus', 7)).toBeNull()
  })

  it("doesn't give a run to another learner signed in in the same tab", () => {
    saveRun('refresh', saved)

    expect(loadSavedRun('refresh', 8)).toBeNull()
  })

  it.each([
    ['not JSON', '{'],
    ['nothing', 'null'],
    ['no user', JSON.stringify({ ...saved, userId: '7' })],
    ['an empty run', JSON.stringify({ ...saved, run: [], index: 0 })],
    ['a question without id', JSON.stringify({ ...saved, run: [{}] })],
    ['a position past the end', JSON.stringify({ ...saved, index: 2 })],
    ['a negative position', JSON.stringify({ ...saved, index: -1 })],
    ['a fractional position', JSON.stringify({ ...saved, index: 0.5 })],
    ['an unknown phase', JSON.stringify({ ...saved, phase: 'done' })],
    ['no note', JSON.stringify({ ...saved, note: null })],
    ['no tally', JSON.stringify({ ...saved, tally: 'richtig' })],
    ['no count of newly learned', JSON.stringify({ ...saved, newlyLearned: '1' })],
  ])('drops a stored run with %s', (_, stored) => {
    window.sessionStorage.setItem(savedRunKey('refresh'), stored)

    expect(loadSavedRun('refresh', 7)).toBeNull()
  })

  it('forgets one run, or all of them but nothing else', () => {
    saveRun('refresh', saved)
    saveRun('focus', saved)
    window.sessionStorage.setItem('other', 'kept')

    forgetSavedRun('refresh')
    expect(loadSavedRun('refresh', 7)).toBeNull()
    expect(loadSavedRun('focus', 7)).toEqual(saved)

    forgetAllSavedRuns()
    expect(loadSavedRun('focus', 7)).toBeNull()
    expect(window.sessionStorage.getItem('other')).toBe('kept')
  })

  it('carries on when the storage is blocked', () => {
    saveRun('focus', saved)
    for (const method of ['setItem', 'getItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked')
      })
    }

    expect(() => saveRun('refresh', saved)).not.toThrow()
    expect(loadSavedRun('refresh', 7)).toBeNull()
    expect(() => forgetSavedRun('refresh')).not.toThrow()
    expect(() => forgetAllSavedRuns()).not.toThrow()
  })
})
