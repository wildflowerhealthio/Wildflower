import { createFileRoute, Outlet } from '@tanstack/react-router'
import { LoadingLine, NoPatientCard, requirePatient } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { PatientStatus } from '../../-patient-status.tsx'

/** One patient's pages: whose record it is, over the open page. */
function PatientPages(): JSX.Element {
  const { patientId } = Route.useParams()
  return (
    <>
      <PatientStatus patientChoice={{ kind: 'patient', patientId }} />
      <Outlet />
    </>
  )
}

/**
 * `/patients/$patientId`, one patient's pages: their rules, a rule's days
 * and a day's values.
 *
 * @remarks
 * The loader reads the patient first (`requirePatient`, on the cache the
 * patient line reads), so an id the server has no patient under shows the
 * no-patient card in place of the page. The pages remount per patient
 * (`remountDeps`): nothing one patient's pages hold carries over to the
 * next.
 */
const Route = createFileRoute('/patients/$patientId')({
  loader: ({ context: { queryClient, runAuthed }, params: { patientId } }) =>
    requirePatient(queryClient, runAuthed, patientId),
  remountDeps: ({ params }) => params.patientId,
  pendingComponent: () => <LoadingLine subject="the patient" />,
  component: PatientPages,
  notFoundComponent: NoPatientCard,
})

export { Route }
