import { useState, type FormEvent } from 'react'

import { apiClient } from '../api/client'
import type { AdminSettings, TokenPackageSettings } from '../api/types'
import { useApiQuery } from '../hooks/useApiQuery'
import { useAsyncAction } from '../hooks/useAsyncAction'
import { PACKAGE_LABELS, PACKAGE_PRODUCTS, type PackageProduct } from '../labels'
import { ErrorMessage, StatusMessage } from '../components/Messages'
import { buttonClass } from '../components/buttonStyles'

// Euro-and-cent input as a plain string, e.g. "2.99" — kept as text (not a number) so a half-typed
// value ("2.") doesn't get silently mangled while the operator is still typing.
interface PackageForm {
  tokens: string
  price: string
}

interface SettingsForm {
  signupBonusTokens: string
  examCheckTokens: string
  packages: Record<PackageProduct, PackageForm>
}

function toForm(settings: AdminSettings): SettingsForm {
  const packages = Object.fromEntries(
    PACKAGE_PRODUCTS.map((product) => [
      product,
      { tokens: String(settings[product].tokens), price: (settings[product].price_cents / 100).toFixed(2) },
    ]),
  ) as Record<PackageProduct, PackageForm>
  return {
    signupBonusTokens: String(settings.signup_bonus_tokens),
    examCheckTokens: String(settings.exam_check_tokens ?? ''),
    packages,
  }
}

// A non-negative integer typed as text, e.g. a token count.
function parseWholeNumber(value: string): number | null {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

// A non-negative euro-and-cent amount typed as text, converted to whole cents.
function parseEurCents(value: string): number | null {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null
}

function buildPayload(form: SettingsForm): AdminSettings | null {
  const signupBonusTokens = parseWholeNumber(form.signupBonusTokens)
  const packages: Partial<Record<PackageProduct, TokenPackageSettings>> = {}
  for (const product of PACKAGE_PRODUCTS) {
    const tokens = parseWholeNumber(form.packages[product].tokens)
    const priceCents = parseEurCents(form.packages[product].price)
    if (tokens === null || priceCents === null) return null
    packages[product] = { tokens, price_cents: priceCents }
  }
  const examCheckTokens = parseWholeNumber(form.examCheckTokens)
  if (signupBonusTokens === null || examCheckTokens === null || examCheckTokens < 1) return null
  return {
    signup_bonus_tokens: signupBonusTokens,
    exam_check_tokens: examCheckTokens,
    ...(packages as Record<PackageProduct, TokenPackageSettings>),
  }
}

const INPUT = 'border border-ink-soft bg-surface px-3 py-2 text-base text-ink sm:text-sm'
const LABEL = 'flex flex-col gap-1 text-sm text-ink-soft'

// App-wide admin settings (/admin/settings): every token-package price and the signup bonus (ADR-0043),
// and what the Lotsen-Check of a whole exam costs (ADR-0072).
// AdminLayout does the admin check. PUT replaces all of it at once, so the form always submits
// the full set, not just the field the operator touched.
export function AdminSettingsPage() {
  const query = useApiQuery('admin-settings', () => apiClient.get<AdminSettings>('/admin/settings'))
  if (query.failed) {
    return <ErrorMessage onRetry={query.reload}>Die Einstellungen konnten nicht geladen werden.</ErrorMessage>
  }
  if (!query.data) return <p className="text-sm text-ink-soft">Lädt …</p>
  return <SettingsEditor initial={query.data} />
}

function SettingsEditor({ initial }: { initial: AdminSettings }) {
  const [form, setForm] = useState(() => toForm(initial))
  const { run, isPending: isSaving, error, setError } = useAsyncAction()
  const [saved, setSaved] = useState(false)

  function updatePackage(product: PackageProduct, patch: Partial<PackageForm>) {
    setForm((current) => ({
      ...current,
      packages: { ...current.packages, [product]: { ...current.packages[product], ...patch } },
    }))
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    const payload = buildPayload(form)
    if (!payload) {
      setError(
        'Bitte bei jedem Feld eine gültige, nicht-negative Zahl eingeben; der Lotsen-Check der Probeprüfung kostet mindestens 1 Token.',
      )
      return
    }
    await run(async () => {
      setForm(toForm(await apiClient.put<AdminSettings>('/admin/settings', payload)))
      setSaved(true)
    }, 'Die Einstellungen konnten nicht gespeichert werden.')
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={handleSave}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-soft">
          Preise (ADR-0043): Preise und Mengen der Token-Pakete gelten nach spätestens einer Minute auf der Seite Preise
          und bei Stripe, also für echte Abbuchungen. Ein bereits gestarteter Checkout behält Preis und Menge vom Start.
        </p>
        <label className={LABEL} htmlFor="signup-bonus-tokens">
          Geschenkte Tokens bei Anmeldung
          <input
            id="signup-bonus-tokens"
            type="number"
            min={0}
            value={form.signupBonusTokens}
            onChange={(event) => setForm({ ...form, signupBonusTokens: event.target.value })}
            className={INPUT}
          />
        </label>
        <label className={LABEL} htmlFor="exam-check-tokens">
          Tokens für den Lotsen-Check einer ganzen Probeprüfung
          <input
            id="exam-check-tokens"
            type="number"
            min={1}
            value={form.examCheckTokens}
            onChange={(event) => setForm({ ...form, examCheckTokens: event.target.value })}
            className={INPUT}
          />
          <span className="text-xs">
            Gilt für Läufe, die danach starten; ein laufender behält seinen Preis, auch für Erstattungen.
          </span>
        </label>
        {PACKAGE_PRODUCTS.map((product) => (
          <fieldset key={product} className="flex flex-col gap-2 border border-border p-3">
            <legend className="px-1 text-sm text-ink">{PACKAGE_LABELS[product]}</legend>
            <label className={LABEL} htmlFor={`${product}-tokens`}>
              Tokens
              <input
                id={`${product}-tokens`}
                type="number"
                min={0}
                value={form.packages[product].tokens}
                onChange={(event) => updatePackage(product, { tokens: event.target.value })}
                className={INPUT}
              />
            </label>
            <label className={LABEL} htmlFor={`${product}-price`}>
              Preis (€)
              <input
                id={`${product}-price`}
                type="number"
                min={0}
                step="0.01"
                value={form.packages[product].price}
                onChange={(event) => updatePackage(product, { price: event.target.value })}
                className={INPUT}
              />
            </label>
          </fieldset>
        ))}
      </div>

      <ErrorMessage>{error}</ErrorMessage>
      <StatusMessage>{saved ? 'Gespeichert.' : null}</StatusMessage>
      <button type="submit" disabled={isSaving} className={buttonClass('primary', { tone: 'admin' })}>
        Speichern
      </button>
    </form>
  )
}
