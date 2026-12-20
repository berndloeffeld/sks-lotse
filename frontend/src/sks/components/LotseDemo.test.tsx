import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import samples from '../data/landing_samples.gen.json'
import { LotseDemo } from './LotseDemo'

const FINISHED = 10_000

// The suggestion's box, faded in last.
function suggestion() {
  return screen.getByText('Lotsen-Vorschlag: Teilweise richtig').parentElement
}

function play(ms: number) {
  // Step by step: each step's timer is set by the render of the one before.
  for (let t = 0; t < ms; t += 20) act(() => vi.advanceTimersByTime(20))
}

describe('LotseDemo', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows an official question and its answer word for word, marked as an example', () => {
    render(<LotseDemo />)
    const demo = screen.getByRole('article', { name: 'Beispiel für den Lotsen-Check' })
    expect(demo).toHaveTextContent(samples.questions[0].question_text)
    expect(demo).toHaveTextContent(samples.questions[0].answer_text)
    expect(demo).toHaveTextContent('Beispielantwort')
    expect(demo).toHaveTextContent('Nur ein Vorschlag der KI')
    // No headings: in the hero they would come before what the page is about.
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('types the answer, then fades in the suggestion, and plays again on request', () => {
    render(<LotseDemo />)
    expect(suggestion()).toHaveClass('opacity-0')

    play(1000)
    expect(suggestion()).toHaveClass('opacity-0')
    play(FINISHED)
    expect(suggestion()).toHaveClass('opacity-100')

    fireEvent.click(screen.getByRole('button', { name: 'Noch einmal abspielen' }))
    expect(suggestion()).toHaveClass('opacity-0')
    play(FINISHED)
    expect(suggestion()).toHaveClass('opacity-100')
  })

  it('waits until it is in view', () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    const disconnect = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe = vi.fn()
        disconnect = disconnect
      },
    )
    render(<LotseDemo />)

    act(() => report([{ isIntersecting: false }]))
    play(FINISHED)
    expect(suggestion()).toHaveClass('opacity-0')
    expect(disconnect).not.toHaveBeenCalled()

    act(() => report([{ isIntersecting: true }]))
    expect(disconnect).toHaveBeenCalled()
    play(FINISHED)
    expect(suggestion()).toHaveClass('opacity-100')
  })

  it('offers to try it only where that leads somewhere', () => {
    const onTry = vi.fn()
    const { rerender } = render(<LotseDemo />)
    expect(screen.queryByRole('button', { name: 'Selbst probieren' })).not.toBeInTheDocument()

    rerender(<LotseDemo onTry={onTry} />)
    fireEvent.click(screen.getByRole('button', { name: 'Selbst probieren' }))
    expect(onTry).toHaveBeenCalledOnce()
  })
})
