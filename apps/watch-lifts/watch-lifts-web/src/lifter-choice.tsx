import { useInfiniteQuery } from '@tanstack/react-query'
import {
  fetchPatientPage,
  type PatientPageCursor,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import type { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { pagedQueryStatusOf } from '@wildflowerhealthio/react-kitchen-sink'
import { LoadingLine, LoadingMoreLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { LiftingSession } from '@wildflowerhealthio/watch-lifts-core-js'
import { Match } from 'effect'
import { useState, type JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import type { OpenedWeightsStore } from './opened-weights-store.ts'
import { SessionToSend } from './session-to-send.tsx'
import styles from './lifter-choice.module.css'

const FIRST_PATIENT_PAGE: PatientPageCursor = { first: null }

/** Props for {@link LifterChoice}. */
interface LifterChoiceProps {
  /** Where a send hands the session back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Where `main.tsx` kept the weights the page was opened with. */
  readonly openedWeights: OpenedWeightsStore
  /** The lifters last chosen on this device. */
  readonly chosenLifters: ChosenLiftersStore
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The server's patients to choose who is lifting from, one or two of them,
 * over the session their choice makes ({@link SessionToSend}).
 *
 * @remarks
 * The lifters are chosen here, not by the server's consent step: the grant is
 * `system/`-scoped and carries no patient, and one sign-in reads both
 * lifters' records. The choice starts from the one last made on this device
 * (`chosenLifters`), as far as this server lists those patients, and each
 * change is kept. Once two are chosen the others cannot be: one bar, two
 * lifters (`LiftingSession.MAX_LIFTERS`).
 *
 * A patient without an `id` has nothing to be chosen by, so it gets no row;
 * one without a name is listed by id.
 */
const LifterChoice = ({
  returnTarget,
  openedWeights,
  chosenLifters,
  navigate,
}: LifterChoiceProps): JSX.Element => {
  const runSmart = useRunSmart()
  const patientPages = useInfiniteQuery({
    queryKey: ['watch-lifts', 'patients'],
    queryFn: ({ pageParam }: { readonly pageParam: PatientPageCursor }) =>
      runSmart(fetchPatientPage(pageParam)),
    initialPageParam: FIRST_PATIENT_PAGE,
    getNextPageParam: (lastPage): PatientPageCursor | undefined =>
      lastPage.nextPageUrl === null ? undefined : { pageUrl: lastPage.nextPageUrl },
  })
  const [chosenPatientIds, setChosenPatientIds] = useState(() => chosenLifters.recall())

  const listedPatients = (patientPages.data?.pages ?? []).flatMap((page) =>
    page.items.flatMap((patient): readonly LiftingSession.Patient[] => {
      const patientId = patient.id ?? null
      return patientId === null
        ? []
        : [{ patientId, displayName: HumanName.displayName(patient.name) ?? patientId }]
    })
  )
  const chosenPatients = chosenPatientIds.flatMap((chosenPatientId) =>
    listedPatients.filter(({ patientId }) => patientId === chosenPatientId)
  )
  const everyPlaceIsTaken = chosenPatients.length >= LiftingSession.MAX_LIFTERS

  const choose = (patientIds: readonly string[]): void => {
    setChosenPatientIds(patientIds)
    chosenLifters.remember(patientIds)
  }
  const chosenPatientIdsListed = chosenPatients.map(({ patientId }) => patientId)

  const morePatientsButton = (
    <button
      type="button"
      className="button-2"
      onClick={() => {
        void patientPages.fetchNextPage()
      }}
    >
      More patients
    </button>
  )
  const patientList = (footer: JSX.Element | null): JSX.Element => (
    <>
      <fieldset className={styles['lifter-choice__patients']}>
        <legend className="text-heading-5">Who is lifting?</legend>
        <p className="text-body-3">Choose one or two people.</p>
        {listedPatients.length === 0 && <p className="text-body-3">No patients on this server.</p>}
        {listedPatients.map(({ patientId, displayName }) => {
          const isChosen = chosenPatientIdsListed.includes(patientId)
          return (
            <label key={patientId} className={styles['lifter-choice__patient']}>
              <input
                type="checkbox"
                checked={isChosen}
                disabled={!isChosen && everyPlaceIsTaken}
                onChange={(event): void => {
                  choose(
                    event.target.checked
                      ? [...chosenPatientIdsListed, patientId]
                      : chosenPatientIdsListed.filter((chosen) => chosen !== patientId)
                  )
                }}
              />
              {displayName}
            </label>
          )
        })}
        {footer}
      </fieldset>
      <SessionToSend
        patients={chosenPatients}
        returnTarget={returnTarget}
        openedWeights={openedWeights}
        navigate={navigate}
      />
    </>
  )

  return (
    <section className={styles['lifter-choice']}>
      {Match.value(pagedQueryStatusOf(patientPages)).pipe(
        Match.when({ kind: 'loading' }, () => <LoadingLine subject="patients" />),
        Match.when({ kind: 'failed' }, ({ error }) => (
          <ReadFailureLine subject="patients" error={error} />
        )),
        Match.when({ kind: 'paging', isFetchingNextPage: true }, () =>
          patientList(<LoadingMoreLine />)
        ),
        Match.when({ kind: 'paging' }, () => patientList(morePatientsButton)),
        Match.when({ kind: 'page-failed' }, ({ error }) =>
          patientList(
            <>
              <ReadFailureLine subject="patients" error={error} />
              {morePatientsButton}
            </>
          )
        ),
        Match.when({ kind: 'complete' }, () => patientList(null)),
        Match.exhaustive
      )}
    </section>
  )
}

export { LifterChoice, type LifterChoiceProps }
