import { type PatientSummary, PebbleSettings } from '@wildflowerhealthio/fhir-sync-pebble-core'
import { ReturnTarget, type ReturnTargetStore } from '@wildflowerhealthio/pebble-configuration'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Data, Either, Match, Option } from 'effect'
import type { JSX } from 'react'

import { PatientConfirmation } from './patient-confirmation.tsx'
import styles from './settings-page.module.css'

/**
 * The server is one inside the page: a watch can't reach it, so there is no
 * connection to give one.
 */
class ServerInsidePage extends Data.TaggedClass('ServerInsidePage')<{
  readonly fhirBaseUrl: string
}> {}

/** Why the page will not hand the settings off, in the user's terms. */
const refusalMessage = (
  refusal: PebbleSettings.MissingGrantError | ReturnTarget.ForeignReturnTargetError
): string =>
  Match.valueTags(refusal, {
    MissingGrantError: () =>
      'The server did not grant an access token, so there is nothing to give the watch. ' +
      "Open this page again from the watchapp's settings and sign in again.",
    ForeignReturnTargetError: () =>
      'This page was opened with a return address that is not the Pebble app, so it will ' +
      "not send your connection there. Open it again from the watchapp's settings.",
  })

/** Props for {@link SettingsPage}. */
interface SettingsPageProps {
  /** The connection the SMART grant carried, or why there is none to give a watch. */
  readonly connection: Either.Either<
    PebbleSettings.Connection,
    PebbleSettings.MissingGrantError | ServerInsidePage
  >
  /** Where `main.tsx` kept the Pebble phone app's `return_to`. */
  readonly returnTargets: ReturnTargetStore.Store
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The settings page the Pebble phone app shows once the user has signed in:
 * the server's patients to pick the one the watch will sync to, and the save
 * that sends the connection back to the watch — or, when the page cannot hand
 * off safely, why not. On a server inside the page it lists the patients, and
 * has no save.
 *
 * @remarks
 * The hand-off needs both the connection and the return target, so the two are
 * combined with `Either.all`; a {@link ServerInsidePage} lists the patients,
 * and any other reason is a refusal, worded by {@link refusalMessage}.
 */
const SettingsPage = ({ connection, returnTargets, navigate }: SettingsPageProps): JSX.Element => {
  const handoff = Either.all({ connection, returnTarget: returnTargets.recall() })

  const serverIsInsidePage =
    Either.isLeft(connection) && connection.left._tag === 'ServerInsidePage'

  const confirmationOrError = Either.match(handoff, {
    // oxlint-disable-next-line react/no-unstable-nested-components
    onLeft: (left) =>
      left._tag === 'ServerInsidePage' ? (
        <PatientConfirmation fhirBaseUrl={left.fhirBaseUrl} saveToWatch={Option.none()} />
      ) : (
        <ErrorBanner error={refusalMessage(left)} />
      ),
    // oxlint-disable-next-line react/no-unstable-nested-components
    onRight: ({ connection: grantedConnection, returnTarget }) => (
      <PatientConfirmation
        fhirBaseUrl={grantedConnection.fhirBaseUrl}
        saveToWatch={Option.some((patient: PatientSummary.Type) => {
          navigate(
            ReturnTarget.handoffUrl(
              returnTarget,
              PebbleSettings.toJson(PebbleSettings.withPatient(grantedConnection, patient))
            )
          )
        })}
      />
    ),
  })

  return (
    <>
      <header className={styles['header']}>
        <h1 className="text-heading-3">FHIR Sync for Pebble</h1>
        <p className={cn(styles['subtitle'], 'text-body-3')}>
          {serverIsInsidePage
            ? 'Syncs your Pebble’s steps, sleep and heart rate to the record of the patient you pick.'
            : 'Pick the patient, then save to start syncing your Pebble’s steps, sleep and heart rate to their record.'}
        </p>
      </header>

      {confirmationOrError}
    </>
  )
}

export { ServerInsidePage, SettingsPage, type SettingsPageProps }
