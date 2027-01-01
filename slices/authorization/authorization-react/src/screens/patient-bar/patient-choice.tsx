import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { PatientPillPicker, type PatientOption } from '@wildflowerhealthio/scopes-react'
import type { JSX } from 'react'

import styles from './patient-bar.module.css'

/** Props for {@link PatientChoice}. */
interface PatientChoiceProps {
  readonly patients: readonly PatientOption[]
  /** Whether the patient list is still being read. */
  readonly loading: boolean
  /** Why the patient list could not be read, or `null`. */
  readonly error: Error | null
  /** The selected patient id, or `null` when none has been chosen (or "No patient" was). */
  readonly value: string | null
  /**
   * Whether the grant can go without a patient. `true` ⇒ the picker offers a
   * "No patient" choice; `false` ⇒ a patient must be chosen.
   */
  readonly optional: boolean
  /** The name `patients` were searched by, or empty when they are the server's unfiltered. */
  readonly searchedName: string
  /**
   * Whether `patients` is empty for a reason another search won't help: it
   * could not be read, or the server has none.
   */
  readonly nobodyToChoose: boolean
  readonly onChange: (patientId: string | null) => void
}

/**
 * A consent card's patient control: the {@link PatientPillPicker} once the
 * server's patients are in, or why there is nothing to pick.
 *
 * @remarks
 * Every state is shown, never hidden. An error leaves whoever is still pickable
 * (the picked patient, when a later search failed) in the picker. A grant with
 * patient-context access cannot be approved without a patient, so an empty or
 * unreadable list says so, and that the way forward is to turn off the
 * patient-context access below. An optional patient (a `launch/patient` grant
 * with no patient-context access) is offered as a pick with a "No patient"
 * choice, which an empty list leaves as the only one.
 */
const PatientChoice = ({
  patients,
  loading,
  error,
  value,
  optional,
  searchedName,
  nobodyToChoose,
  onChange,
}: PatientChoiceProps): JSX.Element => {
  if (loading) return <p className={styles['patient-bar__note']}>Loading patients…</p>
  if (nobodyToChoose && (error !== null || !optional)) {
    return (
      <div className={styles['patient-bar__note']}>
        <ErrorBanner error={error} />
        {optional ? null : (
          <p>
            {error === null ? 'This server has no patients to choose from. ' : null}
            Turn off patient access below to allow the rest.
          </p>
        )}
      </div>
    )
  }
  if (patients.length === 0 && !optional) {
    return <p className={styles['patient-bar__note']}>No patient matches “{searchedName}”.</p>
  }
  return (
    <>
      {error === null ? null : (
        <div className={styles['patient-bar__row']}>
          <ErrorBanner error={error} />
        </div>
      )}
      <PatientPillPicker
        patients={patients}
        value={value}
        onChange={onChange}
        onChooseNoPatient={
          optional
            ? (): void => {
                onChange(null)
              }
            : undefined
        }
      />
    </>
  )
}

export { PatientChoice, type PatientChoiceProps }
