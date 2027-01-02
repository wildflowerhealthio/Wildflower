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
 * from the pick the tab keeps for it, and keeps each new pick there. A
 * different `fhirBaseUrl` starts from that server's kept pick.
 */
const PickedLaunchPatientProvider = ({
  fhirBaseUrl,
  children,
}: {
  readonly fhirBaseUrl: string
  readonly children: ReactNode
}): JSX.Element => {
  const [held, setHeld] = useState(() => ({
    fhirBaseUrl,
    pickedPatient: keptLaunchPatientAt(fhirBaseUrl),
  }))
  const pickedPatient =
    held.fhirBaseUrl === fhirBaseUrl ? held.pickedPatient : keptLaunchPatientAt(fhirBaseUrl)
  const pick = (patient: Option.Option<PickableLaunchPatient>): void => {
    keepLaunchPatientAt(fhirBaseUrl, patient)
    setHeld({ fhirBaseUrl, pickedPatient: patient })
  }
  return (
    <PickedLaunchPatientContext value={{ fhirBaseUrl, pickedPatient, pick }}>
      {children}
    </PickedLaunchPatientContext>
  )
}

export { PickedLaunchPatientProvider }
