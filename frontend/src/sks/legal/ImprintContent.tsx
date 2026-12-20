import { CONTACT_EMAIL } from '../contact'
import { OperatorAddress, ProseSection } from '../components/ProseSection'

// The Impressum's text; pages/ImprintPage.tsx shows it.
export function ImprintContent() {
  return (
    <>
      <ProseSection title="Angaben gemäß § 5 DDG">
        <p>Anbieter der Website SKS Lotse (sks-lotse.de):</p>
        <p>
          <OperatorAddress />
        </p>
      </ProseSection>

      <ProseSection title="Umsatzsteuer">
        <p>Gemäß § 19 UStG wird keine Umsatzsteuer ausgewiesen (Kleinunternehmerregelung).</p>
      </ProseSection>

      <ProseSection title="Kontakt">
        <p>E-Mail: {CONTACT_EMAIL}</p>
      </ProseSection>

      <ProseSection title="Inhaltlich verantwortlich gemäß § 18 Abs. 2 MStV">
        <p>
          <OperatorAddress />
        </p>
      </ProseSection>

      <ProseSection title="Verbraucherstreitbeilegung">
        <p>
          Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer
          Verbraucherschlichtungsstelle teilzunehmen (§ 36 VSBG).
        </p>
      </ProseSection>

      <ProseSection title="Haftung für Links">
        <p>
          Unser Angebot enthält Links zu externen Websites Dritter, auf deren Inhalte wir keinen Einfluss haben. Deshalb
          können wir für diese fremden Inhalte auch keine Gewähr übernehmen. Für die Inhalte der verlinkten Seiten ist
          stets der jeweilige Anbieter oder Betreiber der Seiten verantwortlich.
        </p>
      </ProseSection>

      <ProseSection title="Urheberrecht">
        <p>
          Die durch die Seitenbetreiber erstellten Inhalte und Werke auf diesen Seiten unterliegen dem deutschen
          Urheberrecht. Die Vervielfältigung, Bearbeitung, Verbreitung und jede Art der Verwertung außerhalb der Grenzen
          des Urheberrechtes bedürfen der schriftlichen Zustimmung des jeweiligen Autors bzw. Erstellers.
        </p>
      </ProseSection>
    </>
  )
}
