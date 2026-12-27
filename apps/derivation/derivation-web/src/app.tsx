import type { SmartConnection } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  LoadingLine,
  PatientChoiceLine,
  PatientPicker,
  SmartHandshakeGate,
  usePatientChoice,
} from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'
import type { JSX } from 'react'

import styles from './app.module.css'

/**
 * The redirect-target app: completes the SMART handshake under
 * `SmartHandshakeGate`, settles on whose record it is about, and shows the
 * page for it.
 *
 * @remarks
 * Whose record is `smart-app-react`'s `usePatientChoice`: the URL's
 * `?patient=`, else the launch's patient (`connection.launchPatientId`); with
 * neither the page is the `PatientPicker`, "All patients" first. The
 * `PatientChoiceLine` under the title names the choice and goes back to the
 * picker. The title sits above the gate, so it shows while the handshake
 * connects and when it fails.
 */
export const App = (): JSX.Element => (
  <main className={styles.app}>
    <header className={styles['app__header']}>
      <h1 className="text-heading-3">Derivation</h1>
    </header>
    <SmartHandshakeGate connecting={<LoadingLine />}>
      {({ connection }) => <DerivationPage connection={connection} />}
    </SmartHandshakeGate>
  </main>
)

/**
 * The page over a completed handshake's `connection`: the line naming whose
 * record it is about, under the title, then the picker or the rules for the
 * chosen patient, of which there are none yet.
 */
const DerivationPage = ({ connection }: { readonly connection: SmartConnection }): JSX.Element => {
  const { patientChoice, choosePatient, changePatient } = usePatientChoice(
    connection.launchPatientId
  )

  return patientChoice.pipe(
    Option.map((chosen) => (
      <>
        <PatientChoiceLine
          className={styles['app__patient-line']}
          patientChoice={chosen}
          onPatientChange={changePatient}
        />
        <p>No rules are available yet.</p>
      </>
    )),
    Option.getOrElse(() => <PatientPicker onPatientChoice={choosePatient} />)
  )
}
