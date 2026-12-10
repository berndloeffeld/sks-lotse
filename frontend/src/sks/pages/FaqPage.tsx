import { FAQ } from '../faq'
import { FaqAnswer } from '../components/FaqAnswer'
import { PageLayout } from '../components/PageLayout'
import { ProseSection } from '../components/ProseSection'

export function FaqPage() {
  return (
    <PageLayout title="Häufige Fragen zur SKS-Theorieprüfung" nav="public">
      <p className="text-ink-soft">
        Häufige Fragen rund um die SKS-Theorieprüfung und SKS Lotse: woher die Fragen stammen, wie du lernst, was der
        Lotsen-Check kostet und was mit deinen Daten passiert.
      </p>
      {FAQ.map(({ id, question, answer }) => (
        <ProseSection key={id} id={id} title={question}>
          <p>
            <FaqAnswer answer={answer} linkClassName="underline hover:text-primary" />
          </p>
        </ProseSection>
      ))}
    </PageLayout>
  )
}
