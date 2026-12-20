import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import samples from '../data/landing_samples.gen.json'
import { HeroSampleQuestion } from './HeroSampleQuestion'

// The first sample is the demo's.
const [demo, first, second] = samples.questions

function renderSample(guest = true) {
  return render(
    <MemoryRouter>
      <HeroSampleQuestion guest={guest} />
    </MemoryRouter>,
  )
}

async function answerAndGrade(answer: string, grade: string) {
  if (answer) await userEvent.type(screen.getByLabelText('Deine Antwort'), answer)
  await userEvent.click(screen.getByRole('button', { name: 'Lösung anzeigen' }))
  await userEvent.click(screen.getByRole('radio', { name: grade }))
  await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
}

describe('HeroSampleQuestion', () => {
  afterEach(() => {
    delete window.umami
  })

  it('starts with the sample that follows the demo, word for word from the export', () => {
    renderSample()

    expect(screen.getByRole('article', { name: 'Beispielfrage' })).toHaveTextContent(first.question_text)
    // Not a heading: it would lead the landing page's outline.
    expect(screen.queryByRole('heading', { name: first.question_text })).not.toBeInTheDocument()
    expect(screen.getByText(/Frage 1 von 4 · Wetterkunde · Nr/)).toHaveTextContent(`Nr. ${first.number}`)
    expect(screen.queryByText(first.answer_text)).not.toBeInTheDocument()
  })

  it('compares the answer with the official one, takes a grade and leads on to the topic', async () => {
    const track = vi.fn()
    window.umami = { track }
    renderSample()

    await userEvent.type(screen.getByLabelText('Deine Antwort'), 'Bewegte Luft')
    await userEvent.click(screen.getByRole('button', { name: 'Lösung anzeigen' }))
    expect(track).toHaveBeenLastCalledWith('landing_sample_revealed', undefined)
    expect(screen.getByText('Bewegte Luft')).toBeInTheDocument()
    expect(screen.getByText(first.answer_text)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Teilweise richtig' }))
    await userEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(track).toHaveBeenLastCalledWith('landing_sample_graded', { outcome: 'teilweise_richtig' })
    expect(screen.getByRole('status')).toHaveTextContent('Fast. Mit Konto kommt diese Frage wieder')

    const topic = screen.getByRole('link', { name: `Alle Fragen zu „${first.topic_name}“` })
    expect(topic).toHaveAttribute('href', `/learn/${first.subject}/${first.topic}`)
    await userEvent.click(topic)
    expect(track).toHaveBeenLastCalledWith('landing_link_clicked', { target: 'sample_topic' })
  })

  it.each([
    ['Richtig', 'Sitzt.'],
    ['Falsch', 'Kein Problem.'],
  ])('answers the grade %s', async (grade, feedback) => {
    renderSample()
    await answerAndGrade('', grade)
    expect(screen.getByRole('status')).toHaveTextContent(feedback)
  })

  it('reveals without an answer, showing no own answer', async () => {
    renderSample()
    await userEvent.click(screen.getByRole('button', { name: 'Lösung anzeigen' }))
    expect(screen.queryByRole('heading', { name: 'Deine Antwort' })).not.toBeInTheDocument()
    expect(screen.getByText(first.answer_text)).toBeInTheDocument()
  })

  it('goes on to the next question with a fresh answer field, then sums up the round', async () => {
    const track = vi.fn()
    window.umami = { track }
    renderSample()
    await answerAndGrade('irgendwas', 'Richtig')
    await userEvent.click(screen.getByRole('button', { name: 'Nächste Frage' }))

    const card = screen.getByRole('article', { name: 'Beispielfrage' })
    expect(card).toHaveTextContent(`Frage 2 von 4`)
    expect(card).toHaveTextContent(second.question_text)
    expect(card).toHaveFocus()
    expect(screen.getByLabelText('Deine Antwort')).toHaveValue('')

    await answerAndGrade('', 'Falsch')
    await userEvent.click(screen.getByRole('button', { name: 'Nächste Frage' }))
    await answerAndGrade('', 'Richtig')
    await userEvent.click(screen.getByRole('button', { name: 'Nächste Frage' }))
    // The demo's question comes last.
    expect(card).toHaveTextContent(demo.question_text)
    await answerAndGrade('', 'Teilweise richtig')
    expect(screen.queryByRole('button', { name: 'Nächste Frage' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ergebnis ansehen' }))

    expect(track).toHaveBeenLastCalledWith('landing_sample_round_completed', undefined)
    expect(card).toHaveTextContent('4 Fragen geschafft')
    expect(screen.getAllByRole('definition').map((d) => d.textContent)).toEqual(['2', '1', '1'])

    const signup = screen.getByRole('link', { name: 'Kostenloses Konto anlegen' })
    expect(signup).toHaveAttribute('href', '#anmelden')
    await userEvent.click(signup)
    expect(track).toHaveBeenLastCalledWith('signup_cta_clicked', { place: 'landing_sample' })
    const learn = screen.getByRole('link', { name: 'Ohne Anmeldung weiterüben' })
    expect(learn).toHaveAttribute('href', '/learn')
    await userEvent.click(learn)
    expect(track).toHaveBeenLastCalledWith('landing_link_clicked', { target: 'sample_learn' })
  })

  it('turns the demo into the question, ready to write', async () => {
    const track = vi.fn()
    window.umami = { track }
    renderSample()
    expect(screen.getByRole('article', { name: 'Beispiel für den Lotsen-Check' })).toHaveTextContent(demo.question_text)

    await userEvent.click(screen.getByRole('button', { name: 'Selbst probieren' }))
    expect(track).toHaveBeenLastCalledWith('landing_demo_tried', undefined)
    expect(screen.queryByRole('article', { name: 'Beispiel für den Lotsen-Check' })).not.toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Beispielfrage' })).not.toHaveClass('lg:hidden')
    expect(screen.getByLabelText('Deine Antwort')).toHaveFocus()
  })

  it('opens the answer field on a phone only on request', async () => {
    renderSample()
    const field = screen.getByLabelText('Deine Antwort')
    expect(field.closest('div')).toHaveClass('hidden')

    await userEvent.click(screen.getByRole('button', { name: 'Antwort lieber aufschreiben' }))
    expect(field.closest('div')).not.toHaveClass('hidden')
    expect(field).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Antwort lieber aufschreiben' })).not.toBeInTheDocument()
  })

  it('counts nothing when told not to (a logged-in visitor)', async () => {
    const track = vi.fn()
    window.umami = { track }
    renderSample(false)
    await userEvent.click(screen.getByRole('button', { name: 'Selbst probieren' }))
    for (const step of ['Nächste Frage', 'Nächste Frage', 'Nächste Frage', 'Ergebnis ansehen']) {
      await answerAndGrade('x', 'Richtig')
      await userEvent.click(screen.getByRole('button', { name: step }))
    }
    expect(screen.queryByRole('link', { name: 'Kostenloses Konto anlegen' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Weiter lernen' })).toHaveAttribute('href', '/learn')
    expect(track).not.toHaveBeenCalled()
  })
})
