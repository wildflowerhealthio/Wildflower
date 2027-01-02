import type { Option } from 'effect'
import { type JSX, type ReactNode, useState } from 'react'

import {
  keepLaunchPatientAt,
  keptLaunchPatientAt,
  type PickableLaunchPatient,
  PickedLaunchPatientContext,
} from './picked-launch-patient.ts'

/**
 * Holds who apps are opened for on the server at `fhirBaseUrl`, starting
 * from the pick the tab keeps for it, and keeps each new pick there. Keyed
 * by `fhirBaseUrl` where it is mounted, so another server starts from its
 * own kept pick.
 */
const PickedLaunchPatientProvider = ({
  fhirBaseUrl,
  children,
}: {
  readonly fhirBaseUrl: string
  readonly children: ReactNode
}): JSX.Element => {
  const [pickedPatient, setPickedPatient] = useState(() => keptLaunchPatientAt(fhirBaseUrl))
  const pick = (patient: Option.Option<PickableLaunchPatient>): void => {
    keepLaunchPatientAt(fhirBaseUrl, patient)
    setPickedPatient(patient)
  }
  return (
    <PickedLaunchPatientContext value={{ fhirBaseUrl, pickedPatient, pick }}>
      {children}
    </PickedLaunchPatientContext>
  )
}

export { PickedLaunchPatientProvider }
