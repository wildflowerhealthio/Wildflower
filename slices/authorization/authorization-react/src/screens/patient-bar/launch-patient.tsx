import { patientOptionLineOf } from '@wildflowerhealthio/patients-react'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { useId, type JSX, type ReactNode } from 'react'

import { LaunchPatientNameRead } from './launch-patient-name-read.ts'
import styles from './launch-patient.module.css'

/** What the line says of the launch's patient `patientId`, as far as their name was read. */
const lineOf = (patientId: string, nameRead: LaunchPatientNameRead): ReactNode =>
  LaunchPatientNameRead.$match(nameRead, {
    Reading: () => (
      <>
        Opened for the patient <code>{patientId}</code>. Reading their name…
      </>
    ),
    Read: ({ patient }) => (
      <>
        Opened for <strong>{patientOptionLineOf(patient)}</strong>
      </>
    ),
    Unreadable: () => (
      <>
        Opened for the patient <code>{patientId}</code>. Couldn't read their name.
      </>
    ),
  })

interface LaunchPatientProps {
  /** The patient the launch names. */
  readonly patientId: string
  readonly nameRead: LaunchPatientNameRead
  /** The card's own frame around the line. */
  readonly className?: string
}

/**
 * The consent card's line naming the patient the app was opened for, in
 * place of the patient bar: a launch names its patient, so there is nobody
 * to pick. It says who the launch is for whatever the app asks for.
 */
const LaunchPatient = ({ patientId, nameRead, className }: LaunchPatientProps): JSX.Element => {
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
      <p className={styles['launch-patient__line']}>{lineOf(patientId, nameRead)}</p>
    </div>
  )
}

export { LaunchPatient }
export type { LaunchPatientProps }
