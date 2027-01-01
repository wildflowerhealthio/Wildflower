import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX, ReactNode } from 'react'

import styles from './launch-patient.module.css'

/** The launch's patient's name, as the card's composer read it. */
interface LaunchPatientName {
  /** Their name once read; `null` while it is read, or when it couldn't be. */
  readonly displayName: string | null
  readonly loading: boolean
}

interface LaunchPatientProps {
  /** The id of the patient the launch names. */
  readonly patientId: string
  /** Their name. Absent ⇒ the line names them by id. */
  readonly name?: LaunchPatientName
  /** The card's own frame around the line. */
  readonly className?: string
}

/** The line for the patient `patientId`, by `name` as far as it was read. */
const lineFor = (patientId: string, name: LaunchPatientName | undefined): ReactNode => {
  if (name !== undefined && name.displayName !== null) {
    return (
      <>
        Opened for <strong>{name.displayName}</strong>
      </>
    )
  }
  if (name?.loading === true) return 'Opened for a patient. Reading their name…'
  return (
    <>
      Opened for the patient <code>{patientId}</code>
      {name === undefined ? null : ". Couldn't read their name."}
    </>
  )
}

/**
 * The consent card's line naming the patient the app was opened for, in
 * place of the patient bar: a launch names its patient, so there is nobody
 * to pick. It says who the launch is for whatever the app asks for.
 */
const LaunchPatient = ({ patientId, name, className }: LaunchPatientProps): JSX.Element => (
  <div className={cn(styles['launch-patient'], className)}>
    <p className={styles['launch-patient__eyebrow']}>Patient</p>
    <p className={styles['launch-patient__line']}>{lineFor(patientId, name)}</p>
  </div>
)

export { LaunchPatient }
export type { LaunchPatientName, LaunchPatientProps }
