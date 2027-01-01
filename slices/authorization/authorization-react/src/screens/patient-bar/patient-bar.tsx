import type { PatientOption } from '@wildflowerhealthio/patients-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { pageLayoutStyles, TextField } from '@wildflowerhealthio/react-tundraish'
import type { JSX, Ref } from 'react'

import { PatientChoice } from './patient-choice.tsx'
import styles from './patient-bar.module.css'

/** The patients the patient bar offers, as its composer read them. */
interface PatientOptionsState {
  readonly options: readonly PatientOption[]
  readonly loading: boolean
  /** Why the patient list could not be read, or `null` when it was (or was not asked for). */
  readonly error: Error | null
}

/** The patient bar's search of the server's patients by name. */
interface PatientNameSearch {
  /** The name typed so far. */
  readonly name: string
  readonly onNameChange: (name: string) => void
}

interface PatientBarProps {
  readonly patients: PatientOptionsState
  /** A name search beside the picker. Absent ⇒ the picker lists `patients` alone. */
  readonly patientSearch?: PatientNameSearch
  /** The selected patient id, or `null` when none has been chosen (or "No patient" was). */
  readonly value: string | null
  /** Whether the grant can go without a patient, so the picker offers "No patient". */
  readonly optional: boolean
  /** Whether to say that a patient has to be selected to go on, when one can be. */
  readonly showsPatientMissing: boolean
  readonly onChange: (patientId: string | null) => void
  /** The card's own frame around the bar. */
  readonly className?: string
  readonly ref?: Ref<HTMLDivElement>
}

/**
 * The sunken bar of a consent card that asks whom the approval is for: a name
 * search and the patient picker, or why there is nobody to pick.
 */
const PatientBar = ({
  patients,
  patientSearch,
  value,
  optional,
  showsPatientMissing,
  onChange,
  className,
  ref,
}: PatientBarProps): JSX.Element => {
  const searchedName = patientSearch?.name.trim() ?? ''
  const nobodyToChoose =
    !patients.loading &&
    patients.options.length === 0 &&
    (patients.error !== null || searchedName === '')
  return (
    <div className={cn(styles['patient-bar'], className)} ref={ref}>
      <p className={styles['patient-bar__eyebrow']}>Patient</p>
      {patientSearch !== undefined ? (
        <TextField
          label="Find a patient"
          type="search"
          inputMode="search"
          placeholder="Name"
          value={patientSearch.name}
          onChange={patientSearch.onNameChange}
        />
      ) : null}
      <PatientChoice
        patients={patients.options}
        loading={patients.loading}
        error={patients.error}
        value={value}
        optional={optional}
        searchedName={searchedName}
        nobodyToChoose={nobodyToChoose}
        onChange={onChange}
      />
      {/* With nobody to choose, the bar already says what to do instead. */}
      {showsPatientMissing && !nobodyToChoose ? (
        <p
          className={cn(pageLayoutStyles['error'], styles['patient-bar__row'], 'text-body-3')}
          role="alert"
        >
          Select a patient to continue.
        </p>
      ) : null}
    </div>
  )
}

export { PatientBar }
export type { PatientBarProps, PatientNameSearch, PatientOptionsState }
