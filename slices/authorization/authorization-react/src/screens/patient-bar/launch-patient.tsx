import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { useId, type JSX, type ReactNode } from 'react'

import { LaunchPatientRead } from './launch-patient-read.ts'
import styles from './launch-patient.module.css'

/** What the line says of the launch's patient, as far as their name was read. */
const lineOf: (read: LaunchPatientRead) => ReactNode = LaunchPatientRead.$match({
  Reading: ({ patientId }) => (
    <>
      Opened for the patient <code>{patientId}</code>. Reading their name…
    </>
  ),
  Read: ({ displayName }) => (
    <>
      Opened for <strong>{displayName}</strong>
    </>
  ),
  Unreadable: ({ patientId }) => (
    <>
      Opened for the patient <code>{patientId}</code>. Couldn't read their name.
    </>
  ),
})

interface LaunchPatientProps {
  readonly read: LaunchPatientRead
  /** The card's own frame around the line. */
  readonly className?: string
}

/**
 * The consent card's line naming the patient the app was opened for, in
 * place of the patient bar: a launch names its patient, so there is nobody
 * to pick. It says who the launch is for whatever the app asks for.
 */
const LaunchPatient = ({ read, className }: LaunchPatientProps): JSX.Element => {
  const eyebrowId = useId()
  return (
    <div
      role="group"
      aria-labelledby={eyebrowId}
      className={cn(styles['launch-patient'], className)}
    >
      <p id={eyebrowId} className={styles['launch-patient__eyebrow']}>
        Patient
      </p>
      <p className={styles['launch-patient__line']}>{lineOf(read)}</p>
    </div>
  )
}

export { LaunchPatient }
export type { LaunchPatientProps }
