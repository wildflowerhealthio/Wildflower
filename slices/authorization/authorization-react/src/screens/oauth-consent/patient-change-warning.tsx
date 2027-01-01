import type { JSX } from 'react'

import styles from './patient-change-warning.module.css'

interface PatientChangeWarningProps {
  /** The app's display name. */
  readonly appName: string
  /** The name of the patient the approval is for. */
  readonly patientName: string
  /** The `patient/` scopes the app's standing grant already holds. */
  readonly standingScopes: readonly string[]
  /** Whether the acknowledgment checkbox is currently ticked. */
  readonly acknowledged: boolean
  /** Called with the checkbox's new state when the Owner ticks or unticks it. */
  readonly onAcknowledgeChange: (acknowledged: boolean) => void
}

/**
 * The callout shown under the patient bar when the Owner picks a patient the
 * app's standing access does not reach yet.
 *
 * @remarks
 * An app holds one set of scopes, for whichever patient it was last approved
 * for: there is no narrower access for one patient than for another. So
 * approving for a new patient gives the app everything it already holds for
 * that patient too, whatever is ticked on the card. The callout lists that
 * access and owns the acknowledgment checkbox; `OAuthConsentCard` decides
 * when it shows and gates Allow on the checkbox.
 */
const PatientChangeWarning = ({
  appName,
  patientName,
  standingScopes,
  acknowledged,
  onAcknowledgeChange,
}: PatientChangeWarningProps): JSX.Element => (
  <div className={styles['callout']} role="note">
    <p className={styles['heading']}>
      <span aria-hidden="true" className={styles['icon']}>
        ⚠
      </span>
      {appName} keeps the access it already has
    </p>
    <p className={styles['body']}>
      {appName} was already allowed the access below. Allowing it for {patientName} gives it all of
      this access to {patientName}'s records, whatever you choose further down.
    </p>
    <ul className={styles['scope-list']}>
      {standingScopes.map((scope) => (
        <li key={scope}>{scope}</li>
      ))}
    </ul>
    <label className={styles['acknowledge']}>
      <input
        type="checkbox"
        className={styles['checkbox']}
        checked={acknowledged}
        onChange={(event) => {
          onAcknowledgeChange(event.target.checked)
        }}
      />
      Give {appName} this access to {patientName}'s records
    </label>
  </div>
)

export { PatientChangeWarning }
export type { PatientChangeWarningProps }
