import { createFileRoute } from '@tanstack/react-router'
import type { JSX } from 'react'

import { PatientStatus } from './-patient-status.tsx'

/**
 * Every patient's page: a rule works on one person's record, so there is no
 * plan to show until a patient is picked.
 */
function EveryPatientsRules(): JSX.Element {
  return (
    <>
      <PatientStatus patientChoice={{ kind: 'all-patients' }} />
      <p className="text-body-3">
        Each rule works on one person's record. Change the patient to one person to see what their
        rules make and what is saved on the server.
      </p>
    </>
  )
}

/** `/rules`, every patient's rules, which the picker's All patients opens. */
const Route = createFileRoute('/rules')({
  component: EveryPatientsRules,
})

export { Route }
