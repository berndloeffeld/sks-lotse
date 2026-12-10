import type { Question } from '../api/types'
import { OfficialAnswerBox } from './AnswerBox'
import { QuestionImages } from './QuestionImages'
import { RichText } from './RichText'
import { sectionHeading } from './headingStyles'

// Every question of a topic with its official answer, each folded shut, below the practice run
// (ADR-0054): to look one up, and so the page's HTML carries the whole topic for search engines,
// while the answer stays hidden until it is opened. The wording is the official catalog's, unchanged.
// The intro only repeats the topic's catalog name and subject, so the page's text carries the words
// of its title and H1.
export function TopicQuestionList({
  questions,
  topicName,
  subjectLabel,
}: {
  questions: Question[]
  topicName: string
  subjectLabel: string
}) {
  return (
    <section aria-labelledby="topic-questions" className="flex flex-col gap-3 border-t border-border pt-8">
      <h2 id="topic-questions" className={sectionHeading}>
        Alle Fragen dieses Themas
      </h2>
      <p className="text-sm text-ink-soft">
        Alle {questions.length} amtlichen SKS-Fragen zum Thema „{topicName}“ im Fach {subjectLabel}, jeweils mit der
        amtlichen Antwort zum Aufklappen.
      </p>
      <ul className="flex flex-col">
        {questions.map((question) => (
          <li key={question.id} id={`frage-${question.number}`} className="border-b border-border last:border-b-0">
            <details className="group py-3">
              <summary className="flex cursor-pointer gap-3 text-ink marker:content-none">
                <span className="shrink-0 font-mono text-xs leading-6 text-ink-soft">Nr. {question.number}</span>
                <span className="flex-1 leading-6 whitespace-pre-line">
                  <RichText text={question.question_text} />
                </span>
                <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-90">
                  ›
                </span>
              </summary>
              <div className="mt-3 flex flex-col gap-2 pl-12">
                <QuestionImages images={question.question_images} part="question" />
                <OfficialAnswerBox
                  text={question.answer_text}
                  images={question.answer_images}
                  derivation={question.derivation}
                  headingLevel="none"
                />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  )
}
