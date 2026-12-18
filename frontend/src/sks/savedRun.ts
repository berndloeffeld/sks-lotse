import type { GradingOutcome, Question } from './api/types'

// Where a learner's practice run stands, kept in this tab (sessionStorage), so a run survives the
// session running out mid-run: the login page takes over, and after logging in again the run goes on
// where it stopped instead of a new one being drawn (the Auffrischen session is a fresh random
// sample on every fetch). The run's questions are kept whole for that reason, not just their ids.
// Catalog text and the learner's own note, never anything the server holds about the account.
//
// Only that case resumes: PracticeRun forgets the run when it ends, when the learner leaves it while
// signed in, and logout forgets every run (registerBrowserDataCleanup), so starting a run on purpose
// always starts a new one. A reload of the page resumes too, since nothing gets to forget it then.

export type SavedPhase = 'answer' | 'assess'

export interface SavedRun {
  userId: number
  run: Question[]
  index: number
  phase: SavedPhase
  note: string
  tally: GradingOutcome[]
  newlyLearned: number
}

const PREFIX = 'sks-lotse:practice-run:'
export const savedRunKey = (runKey: string) => `${PREFIX}${runKey}`

// Something stored that doesn't have this shape (an older version, edited by hand) or that stands
// past its end is dropped rather than half-used.
function isSavedRun(value: unknown): value is SavedRun {
  const saved = value as SavedRun | null
  return (
    typeof saved === 'object' &&
    saved !== null &&
    typeof saved.userId === 'number' &&
    Array.isArray(saved.run) &&
    saved.run.length > 0 &&
    saved.run.every((question) => typeof question?.id === 'number') &&
    Number.isInteger(saved.index) &&
    saved.index >= 0 &&
    saved.index < saved.run.length &&
    (saved.phase === 'answer' || saved.phase === 'assess') &&
    typeof saved.note === 'string' &&
    Array.isArray(saved.tally) &&
    typeof saved.newlyLearned === 'number'
  )
}

// The run kept under `runKey`, if it is this learner's — a different account signed in in the same
// tab starts its own.
export function loadSavedRun(runKey: string, userId: number): SavedRun | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(savedRunKey(runKey)) ?? 'null') as unknown
    return isSavedRun(stored) && stored.userId === userId ? stored : null
  } catch {
    return null
  }
}

export function saveRun(runKey: string, saved: SavedRun) {
  try {
    window.sessionStorage.setItem(savedRunKey(runKey), JSON.stringify(saved))
  } catch {
    // Private mode or storage full: the run still works, it just won't survive a new login.
  }
}

export function forgetSavedRun(runKey: string) {
  try {
    window.sessionStorage.removeItem(savedRunKey(runKey))
  } catch {
    // Storage blocked: there is nothing stored to forget either.
  }
}

// Every run in this tab: on logout and after deleting the account, so a shared device keeps no
// question or note of the person who used it.
export function forgetAllSavedRuns() {
  try {
    const keys = Array.from({ length: window.sessionStorage.length }, (_, i) => window.sessionStorage.key(i))
    for (const key of keys) if (key?.startsWith(PREFIX)) window.sessionStorage.removeItem(key)
  } catch {
    // Storage blocked: there is nothing stored to forget either.
  }
}
