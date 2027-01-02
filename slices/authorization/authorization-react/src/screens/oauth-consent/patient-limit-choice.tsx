import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { PatientChecklist } from '@wildflowerhealthio/patients-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner, RadioGroup } from '@wildflowerhealthio/react-tundraish'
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
   * The patient the launch names, whom the approval's token is for, so the
   * limit has to admit them. `null` when the launch names nobody.
   */
  readonly launchPatientId: string | null
  /**
   * Whom the app is already allowed for. An approval only adds to that, so
   * under anyone there is nothing to choose, and the patients among them
   * can't be unticked.
   */
  readonly alreadyAllowedFor: PatientLimit.Type
  /** Whether a patient already allowed goes by id because their names couldn't be read. */
  readonly alreadyAllowedNamesUnreadable: boolean
  /** The patients whose ticks can't be taken off: the launch's and those already allowed. */
  readonly fixedPatientIds: readonly string[]
  /** The patients already allowed whom the server didn't find. */
  readonly unfoundPatientIds: readonly string[]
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
  alreadyAllowedFor,
  alreadyAllowedNamesUnreadable,
  fixedPatientIds,
  unfoundPatientIds,
  onChange,
  children,
  className,
}: PatientLimitChoiceProps): JSX.Element => {
  const radioName = useId()
  // Without a launch patient the approval's token is for a listed patient,
  // so the list matters under Anyone too.
  const showsListState = value.kind === 'patients' || launchPatientId === null
  // A row for somebody the server didn't find is nobody to choose.
  const nobodyToChoose =
    launchPatientId === null &&
    !patients.loading &&
    patients.options.every((patient) => unfoundPatientIds.includes(patient.id))
  const alreadyAllowedForAnyone = alreadyAllowedFor.kind === 'anyone'
  const alreadyAllowedForPatients = PatientLimit.admitsSomeoneOutside(
    alreadyAllowedFor,
    PatientLimit.nobody
  )
  // Each fixed row says its own reason: the launch's patient may be the one
  // this approval adds, beside others already allowed.
  const fixedReasonOf = (patientId: string): string => {
    if (!PatientLimit.admits(alreadyAllowedFor, patientId)) {
      return `${appName} is being opened for them`
    }
    return unfoundPatientIds.includes(patientId)
      ? `${appName} is already allowed for them. They couldn't be found or read on this server.`
      : `${appName} is already allowed for them`
  }
  return (
    <div className={cn(styles['patient-limit-choice'], className)}>
      <RadioGroup
        name={radioName}
        legend={`Who ${appName} may be opened for`}
        value={value.kind}
        options={[
          { value: 'anyone', label: 'Anyone' },
          // The app stays allowed for anyone whatever is approved.
          { value: 'patients', label: 'Specific patients', disabled: alreadyAllowedForAnyone },
        ]}
        onChange={(kind) => {
          // Specific patients starts again from the fixed ticks alone.
          onChange(
            kind === 'anyone' ? PatientLimit.anyone : PatientLimit.onlyPatients(fixedPatientIds)
          )
        }}
      />
      {alreadyAllowedForPatients ? (
        <p className={styles['patient-limit-choice__note']}>
          {alreadyAllowedForAnyone
            ? `${appName} is already allowed for anyone. Allowing this leaves that as it is.`
            : `${appName} is already allowed for some patients, whose ticks can't be taken off. Allowing this only adds patients.`}
        </p>
      ) : null}
      {alreadyAllowedNamesUnreadable ? (
        <p className={styles['patient-limit-choice__note']}>
          Couldn't read the names of the patients already allowed.
        </p>
      ) : null}
      {value.kind === 'patients' ? (
        <PatientChecklist
          className={styles['patient-limit-choice__checklist']}
          label="Specific patients"
          patients={patients.options}
          value={value.ids}
          fixedPatientIds={fixedPatientIds}
          fixedReasonOf={fixedReasonOf}
          onChange={(patientIds) => {
            onChange(PatientLimit.onlyPatients(patientIds))
          }}
        />
      ) : null}
      {showsListState && patients.loading ? (
        <p role="status" className={styles['patient-limit-choice__note']}>
          Loading patients…
        </p>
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
