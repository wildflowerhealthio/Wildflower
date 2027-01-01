import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { PatientChecklist } from '@wildflowerhealthio/patients-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner, RadioGroup } from '@wildflowerhealthio/react-tundraish'
import { Array } from 'effect'
import { useId, type JSX, type ReactNode } from 'react'

import type { PatientOptionsState } from '../patient-bar/index.ts'
import styles from './patient-limit-choice.module.css'

interface PatientLimitChoiceProps {
  /** The app's display name. */
  readonly appName: string
  /**
   * The patients the checklist offers: the server's, not the matches of a
   * name search, and the launch's patient among them.
   */
  readonly patients: PatientOptionsState
  /** The limit chosen so far. */
  readonly value: PatientLimit.Type
  /**
   * The patient the launch names, whose tick can't be taken off: the
   * approval's token is for them, so the limit has to admit them. `null` when
   * the launch names nobody.
   */
  readonly launchPatientId: string | null
  readonly onChange: (limit: PatientLimit.Type) => void
  /** What else the card asks in the same frame, under the limit. */
  readonly children?: ReactNode
  /** The card's own frame around the choice. */
  readonly className?: string
}

/**
 * The consent card's choice of the patient limit an approval sets: who the
 * app's `patient/` scopes may reach. **Anyone**, or **Specific patients**,
 * which unfolds a checklist of the server's patients (`patients-react`'s
 * `PatientChecklist`, which keeps the limit in the list's order and to the
 * patients it shows).
 */
const PatientLimitChoice = ({
  appName,
  patients,
  value,
  launchPatientId,
  onChange,
  children,
  className,
}: PatientLimitChoiceProps): JSX.Element => {
  const radioName = useId()
  // Without a launch patient the approval's token is for a listed patient,
  // so the list matters under Anyone too.
  const showsListState = value.kind === 'patients' || launchPatientId === null
  const nobodyToChoose =
    launchPatientId === null && !patients.loading && patients.options.length === 0
  return (
    <div className={cn(styles['patient-limit-choice'], className)}>
      <RadioGroup
        name={radioName}
        legend={`Who ${appName} may be opened for`}
        value={value.kind}
        options={[
          { value: 'anyone', label: 'Anyone' },
          { value: 'patients', label: 'Specific patients' },
        ]}
        onChange={(kind) => {
          // Specific patients starts again from the launch's patient alone.
          onChange(
            kind === 'anyone'
              ? PatientLimit.anyone
              : PatientLimit.onlyPatients(Array.fromNullable(launchPatientId))
          )
        }}
      />
      {value.kind === 'patients' ? (
        <PatientChecklist
          className={styles['patient-limit-choice__checklist']}
          label="Specific patients"
          patients={patients.options}
          value={value.ids}
          fixedPatientIds={Array.fromNullable(launchPatientId)}
          fixedReason={`${appName} is being opened for them`}
          onChange={(patientIds) => {
            onChange(PatientLimit.onlyPatients(patientIds))
          }}
        />
      ) : null}
      {showsListState && patients.loading ? (
        <p className={styles['patient-limit-choice__note']}>Loading patients…</p>
      ) : null}
      {showsListState ? <ErrorBanner error={patients.error} /> : null}
      {nobodyToChoose ? (
        <p className={styles['patient-limit-choice__note']}>
          {patients.error === null ? 'This server has no patients to choose from. ' : null}
          Turn off patient access below to allow the rest.
        </p>
      ) : null}
      {children}
    </div>
  )
}

export { PatientLimitChoice }
export type { PatientLimitChoiceProps }
