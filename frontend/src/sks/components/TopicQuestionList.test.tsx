import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import type { Question } from '../api/types'
import { TopicQuestionList } from './TopicQuestionList'

const QUESTIONS: Question[] = [
  {
    id: 1,
    subject: 'navigation',
    number: 29,
    topic: 'seekarten',
    question_text: 'Wo sind die Symbole erklärt?',
    answer_text: 'In der Karte 1.',
    question_images: [{ src: 'frage.png', width: 300, height: 100 }],
    answer_images: [],
    derivation: [{ text: 'Die Symbole stehen in **Karte 1**.' }],
  },
  {
    id: 2,
    subject: 'navigation',
    number: 30,
    topic: 'seekarten',
    question_text: 'Skizziere die Lichter.',
    answer_text: '',
    question_images: [],
    answer_images: [{ src: 'skizze.png', width: 300, height: 100 }],
    derivation: [],
  },
]

describe('TopicQuestionList', () => {
  it('lists every question folded shut, each with an anchor, its answer in the page', async () => {
    const { container } = render(
      <TopicQuestionList questions={QUESTIONS} topicName="Seekarten" subjectLabel="Navigation" />,
    )
    const list = screen.getByRole('region', { name: 'Alle Fragen dieses Themas' })

    // The intro repeats the topic's name and subject, for the words of the page's title and H1.
    expect(list).toHaveTextContent('Alle 2 amtlichen SKS-Fragen zum Thema „Seekarten“ im Fach Navigation')
    // The answer's label repeats down the list, so it isn't a heading there.
    expect(screen.getAllByText('Amtliche Antwort')).toHaveLength(2)
    expect(screen.queryByRole('heading', { name: 'Amtliche Antwort' })).not.toBeInTheDocument()

    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(container.querySelector('#frage-29')).toHaveTextContent('Nr. 29')
    const details = container.querySelectorAll<HTMLDetailsElement>('li > details')
    expect([...details].every((d) => !d.open)).toBe(true)
    // In the HTML (for search engines), though hidden until opened.
    expect(container).toHaveTextContent('In der Karte 1.')
    // Only the question with a derivation offers it, inside its official answer, marked as not official (ADR-0065).
    expect(screen.getAllByText('Herleitung anzeigen')).toHaveLength(1)
    expect(container).toHaveTextContent('nicht Teil des amtlichen Fragenkatalogs')

    await userEvent.click(screen.getByText('Wo sind die Symbole erklärt?'))
    expect(details[0].open).toBe(true)
    expect(within(details[0]).getByRole('img', { name: 'Abbildung zur Frage' })).toBeInTheDocument()
    expect(within(details[1]).getByRole('img', { name: 'Abbildung zur amtlichen Antwort' })).toBeInTheDocument()
  })
})
