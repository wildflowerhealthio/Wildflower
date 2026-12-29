import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import type { PatientSummary } from '@wildflowerhealthio/fhir-sync-pebble-core'
import { ErrorBanner, PageLoading } from '@wildflowerhealthio/react-tundraish'
import { PatientPillPicker, type PatientOption } from '@wildflowerhealthio/scopes-react'
import { Option } from 'effect'
import { useState, type JSX } from 'react'

import { PatientDetails } from './patient-details.tsx'
import { usePatientSummariesQuery } from './patient-summaries-query.ts'
import styles from './patient-confirmation.module.css'

/** Said where the save would be when the server is one inside the page. */
const NO_SAVE_FROM_INSIDE_THE_PAGE =
  "A watch can't reach a server inside this page, so there is nothing to save. To set up your watch, open this page from the watchapp's settings and sign in to a Wildflower server."

/** Props for {@link PatientConfirmation}. */
interface PatientConfirmationProps {
  /** The server whose patients are listed. */
  readonly fhirBaseUrl: string
  /** Hands the watch its settings for the picked patient; `None` for a server inside the page, which no watch can reach. */
  readonly saveToWatch: Option.Option<(patient: PatientSummary.Type) => void>
}

/**
 * Lists the server's patients for the user to pick the one the watch will sync
 * to, shows the picked one, and offers the save that hands the settings to the
 * Pebble phone app, or says why a server inside the page has none.
 *
 * @remarks
 * The patient is picked here, not by the server's consent step: the grant is
 * `system/`-scoped and carries no patient, so picking another patient is a
 * click on this page rather than another sign-in. The picker is the consent
 * screen's own `PatientPillPicker`, each patient named by `fhir-r4`'s
 * `HumanName.displayName`, else by id.
 *
 * Every state of the list is shown: loading, a failed read (which also means
 * the token the watch would be given does not work), and a server with no
 * patients. Saving waits on a pick — until then the user has not said who the
 * watch records for — and sends the picked patient's id, name and birth date
 * with the connection, for the watch to show on-device.
 *
 * The search goes through the route context's authed runner
 * ({@link usePatientSummariesQuery}), so it is addressed to the FHIR server
 * the handshake named and carries the granted token.
 */
const PatientConfirmation = ({
  fhirBaseUrl,
  saveToWatch,
}: PatientConfirmationProps): JSX.Element => {
  const patients = usePatientSummariesQuery()
  const [pickedPatientId, setPickedPatientId] = useState<string | null>(null)

  const listedPatients = patients.data ?? []
  const pickedPatient = listedPatients.find((patient) => patient.id === pickedPatientId)
  const patientOptions: readonly PatientOption[] = listedPatients.map((patient) => ({
    id: patient.id,
    displayName: HumanName.displayName(patient.name) ?? patient.id,
  }))

  return (
    <section className={styles['confirmation']} aria-label="Patient">
      {patients.isPending && <PageLoading message="Reading the server's patients…" />}
      <ErrorBanner error={patients.error} />
      {patients.isSuccess && patientOptions.length === 0 && (
        <p className="text-body-3">
          This server has no patients to choose from, so there is no one for the watch to sync to.
        </p>
      )}
      {patientOptions.length > 0 && (
        <PatientPillPicker
          patients={patientOptions}
          value={pickedPatientId}
          onChange={setPickedPatientId}
        />
      )}
      {pickedPatient !== undefined && (
        <PatientDetails patient={pickedPatient} fhirBaseUrl={fhirBaseUrl} />
      )}
      {saveToWatch.pipe(
        Option.map((save) => (
          <div key="actions" className={styles['actions']}>
            <button
              type="button"
              className="button-2"
              disabled={pickedPatient === undefined}
              onClick={(): void => {
                if (pickedPatient !== undefined) save(pickedPatient)
              }}
            >
              Save to watch
            </button>
          </div>
        )),
        Option.getOrElse(() => (
          <p key="no-save" className="text-body-3">
            {NO_SAVE_FROM_INSIDE_THE_PAGE}
          </p>
        ))
      )}
    </section>
  )
}

export { NO_SAVE_FROM_INSIDE_THE_PAGE, PatientConfirmation, type PatientConfirmationProps }
