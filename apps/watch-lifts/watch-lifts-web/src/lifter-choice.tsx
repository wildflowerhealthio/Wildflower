import { useInfiniteQuery, useQueries } from '@tanstack/react-query'
import {
  fetchPatient,
  fetchPatientPage,
  type PatientPageCursor,
  type PatientResource,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import { cn, pagedQueryStatusOf } from '@wildflowerhealthio/react-kitchen-sink'
import { LoadingLine, LoadingMoreLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { Session, type WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, DateTime, Match, Option, pipe } from 'effect'
import { useState, type JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import { SessionToSend } from './session-to-send.tsx'
import styles from './lifter-choice.module.css'

const FIRST_PATIENT_PAGE: PatientPageCursor = { first: null }

/** What a patient without a renderable name is listed as, as `smart-app-react`'s patient picker lists one. */
const UNNAMED_PATIENT = 'No name on record'

/** What the watch calls a lifter whose record has no name. */
const UNNAMED_LIFTER = 'Lifter'

/** A person the server holds, as the list shows them and as someone who may lift. */
interface ListedPatient {
  readonly patient: WorkoutDue.Patient
  /** `born YYYY-MM-DD`, or `null` when the record carries no birth date. */
  readonly birthLine: string | null
}

/** `text` trimmed, or `None` when nothing is left. */
const nonBlank = (text: string | null | undefined): Option.Option<string> =>
  pipe(
    Option.fromNullable(text),
    Option.map((present) => present.trim()),
    Option.filter((trimmed) => trimmed !== '')
  )

/**
 * The names the watch may show a person under, best first
 * (`WorkoutDue.Patient.watchNames`). The watch has room for about
 * `Session.LIFTER_NAME_BYTES` letters, so the first given name of the name
 * the page lists them by comes first, then the given initial with the family
 * name, then the whole name.
 */
const watchNamesOf = (names: PatientResource['name']): WorkoutDue.Patient['watchNames'] =>
  pipe(
    Option.fromNullable(HumanName.displayName(names)),
    Option.match({
      onNone: () => Arr.of(UNNAMED_LIFTER),
      onSome: (displayName) => {
        const current = HumanName.currentName(names, DateTime.unsafeNow())
        const given = Option.flatMap(current, (name) => nonBlank(name.given?.[0]))
        const family = Option.flatMap(current, (name) => nonBlank(name.family))
        return Arr.appendAll(
          Arr.getSomes([
            given,
            Option.zipWith(given, family, (g, f) => `${Arr.fromIterable(g)[0] ?? ''} ${f}`),
          ]),
          Arr.of(displayName)
        )
      },
    })
  )

/**
 * A person the server holds, as someone who may lift: `None` for one without
 * an `id`, who has nothing to be chosen by. Listed as the patient picker
 * lists one: by name, or as having none on record, with the birth date.
 */
const listedPatientOf = (patient: PatientResource): Option.Option<ListedPatient> =>
  pipe(
    Option.fromNullable(patient.id),
    Option.map((patientId) => ({
      patient: {
        patientId,
        displayName: HumanName.displayName(patient.name) ?? UNNAMED_PATIENT,
        watchNames: watchNamesOf(patient.name),
      },
      birthLine: pipe(
        Option.fromNullable(patient.birthDate),
        Option.map((birthDate) => `born ${birthDate}`),
        Option.getOrNull
      ),
    }))
  )

/** Props for {@link LifterChoice}. */
interface LifterChoiceProps {
  /** The lifters last chosen on this device. */
  readonly chosenLifters: ChosenLiftersStore
  /**
   * How many finished workouts are still to be saved. While any is, no
   * session is read or offered: the workout due follows from them.
   */
  readonly unsavedCount: number
  /** Whether sending is the page's main action; see `SessionToSend`. */
  readonly isSendMain: boolean
  /** Hands the session back to the phone, which sends it to the watch. */
  readonly sendSession: (session: Session.OfRecords) => void
}

/**
 * The server's patients to choose who is lifting from, one or two of them,
 * over the session their choice makes ({@link SessionToSend}).
 *
 * @remarks
 * The lifters are chosen here, not by the server's consent step: the grant is
 * `system/`-scoped and carries no patient, and one sign-in reads both
 * lifters' records. Once two are chosen the others cannot be: one bar, two
 * lifters (`Session.MAX_LIFTERS`).
 *
 * The choice starts from the one last made on this device (`chosenLifters`),
 * and each change is kept. A remembered lifter the pages read so far do not
 * list is read by id, and has a row above the list. One this server does not
 * have is said to be missing, and is forgotten at the next change; until the
 * remembered lifters are all read or found missing, no session is shown, so
 * none is headed by one lifter of two without a word.
 *
 * A person whose record can't be read has no row, and the list says how many
 * were left out.
 *
 * The same people lift workout after workout, so the list is folded under a
 * line naming them. It starts open when nobody is remembered, and opens when
 * a remembered lifter is missing or could not be read. Choosing leaves it as
 * it is, so a second lifter can be chosen after the first.
 *
 * While a finished workout is still to be saved, a line says the next
 * workout follows it, in place of the session.
 */
const LifterChoice = ({
  chosenLifters,
  unsavedCount,
  isSendMain,
  sendSession,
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
  /** Whether the list of people is open, once it has been opened or closed. */
  const [isListOpenAsLeft, setIsListOpenAsLeft] = useState<Option.Option<boolean>>(() =>
    chosenPatientIds.length === 0 ? Option.some(true) : Option.none()
  )

  const listedPatients = (patientPages.data?.pages ?? []).flatMap((page) =>
    page.items.flatMap((patient) => Option.toArray(listedPatientOf(patient)))
  )
  const unreadableCount = (patientPages.data?.pages ?? []).reduce(
    (total, page) => total + page.droppedEntryCount,
    0
  )
  const isListed = (patientId: string): boolean =>
    listedPatients.some(({ patient }) => patient.patientId === patientId)
  const chosenIdsNotListed = patientPages.isPending
    ? []
    : chosenPatientIds.filter((patientId) => !isListed(patientId))
  const readsById = useQueries({
    queries: chosenIdsNotListed.map((patientId) => ({
      queryKey: ['watch-lifts', 'patient', patientId],
      queryFn: () => runSmart(fetchPatient(patientId)),
    })),
  })
  const chosenNotListed = chosenIdsNotListed.map((patientId, index) => ({
    patientId,
    read: readsById[index],
    found: pipe(
      Option.fromNullable(readsById[index]?.data),
      Option.flatten,
      Option.flatMap(listedPatientOf)
    ),
  }))
  const chosenPatientsNotListed = chosenNotListed.flatMap(({ found }) => Option.toArray(found))
  const isStillBeingRead = chosenNotListed.some(({ read }) => read?.isPending)
  const missingCount = chosenNotListed.filter(
    ({ read, found }) => read?.isSuccess && Option.isNone(found)
  ).length

  const isAnyoneLeftOut = chosenNotListed.some(
    ({ read, found }) => !read?.isPending && Option.isNone(found)
  )
  const isListOpen = Option.getOrElse(isListOpenAsLeft, () => isAnyoneLeftOut)

  const everyPatient = [...chosenPatientsNotListed, ...listedPatients]
  const chosenPatients = chosenPatientIds.flatMap((chosenPatientId) =>
    everyPatient.filter(({ patient }) => patient.patientId === chosenPatientId)
  )
  /** A chosen lifter by name, with the birth date when the list shows someone else of that name. */
  const chosenNameOf = ({ patient, birthLine }: ListedPatient): string => {
    const isNameShared = everyPatient.some(
      ({ patient: { patientId, displayName } }) =>
        patientId !== patient.patientId && displayName === patient.displayName
    )
    return isNameShared && birthLine !== null
      ? `${patient.displayName} (${birthLine})`
      : patient.displayName
  }
  /** The choice as a change starts from it: without the lifters this server was found not to have. */
  const chosenIdsKept = chosenPatientIds.filter(
    (patientId) =>
      !chosenNotListed.some(
        (notListed) =>
          notListed.patientId === patientId &&
          notListed.read?.isSuccess &&
          Option.isNone(notListed.found)
      )
  )
  const everyPlaceIsTaken = chosenIdsKept.length >= Session.MAX_LIFTERS

  const choose = (patientIds: readonly string[]): void => {
    setChosenPatientIds(patientIds)
    setIsListOpenAsLeft(Option.some(true))
    chosenLifters.remember(patientIds)
  }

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
      <details
        open={isListOpen}
        onToggle={(event): void => {
          setIsListOpenAsLeft(Option.some(event.currentTarget.open))
        }}
      >
        <summary className={cn(styles['lifter-choice__summary'], 'text-body-3')}>
          {chosenPatients.length === 0
            ? 'Who is lifting?'
            : `Lifting: ${chosenPatients.map(chosenNameOf).join(' and ')}`}
          {!isListOpen && (
            <>
              {' '}
              <span className={styles['lifter-choice__change']}>Change</span>
            </>
          )}
        </summary>
        <fieldset className={styles['lifter-choice__patients']}>
          <legend className={cn(styles['lifter-choice__legend'], 'text-body-3')}>
            Choose one or two people.
          </legend>
          {everyPatient.length === 0 && unreadableCount === 0 && (
            <p className="text-body-3">No patients on this server.</p>
          )}
          {everyPatient.map(({ patient: { patientId, displayName }, birthLine }) => {
            const isChosen = chosenIdsKept.includes(patientId)
            return (
              <label key={patientId} className={styles['lifter-choice__patient']}>
                <input
                  type="checkbox"
                  checked={isChosen}
                  disabled={!isChosen && everyPlaceIsTaken}
                  onChange={(event): void => {
                    choose(
                      event.target.checked
                        ? [...chosenIdsKept, patientId]
                        : chosenIdsKept.filter((chosen) => chosen !== patientId)
                    )
                  }}
                />
                <span className={styles['lifter-choice__name']}>
                  {displayName}{' '}
                  {birthLine !== null && (
                    <span className={cn(styles['lifter-choice__birth'], 'text-body-3')}>
                      {birthLine}
                    </span>
                  )}
                </span>
              </label>
            )
          })}
          {unreadableCount > 0 && (
            <p className="text-body-3">
              {unreadableCount === 1
                ? '1 person on this server could not be read, so they are not listed.'
                : `${unreadableCount} people on this server could not be read, so they are not listed.`}
            </p>
          )}
          {footer}
        </fieldset>
      </details>
      {chosenNotListed.map(({ patientId, read }) =>
        read?.isError ? (
          <ReadFailureLine key={patientId} subject="a lifter chosen last time" error={read.error} />
        ) : null
      )}
      {missingCount > 0 && (
        <p className="text-body-3" role="status">
          {missingCount === 1
            ? 'A lifter chosen last time was not found on this server, so they are left out.'
            : 'The lifters chosen last time were not found on this server, so they are left out.'}
        </p>
      )}
      {Match.value({ isStillBeingRead, unsavedCount }).pipe(
        Match.when({ unsavedCount: (count) => count > 0 }, () => (
          <p className="text-body-3" role="status">
            {unsavedCount === 1
              ? 'The next workout is shown once the finished workout above is saved.'
              : 'The next workout is shown once the finished workouts above are saved.'}
          </p>
        )),
        Match.when({ isStillBeingRead: true }, () => (
          <LoadingLine subject="the lifters chosen last time" />
        )),
        Match.orElse(() => (
          <SessionToSend
            patients={chosenPatients.map(({ patient }) => patient)}
            isAnyoneLeftOut={isAnyoneLeftOut}
            isSendMain={isSendMain}
            sendSession={sendSession}
          />
        ))
      )}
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
