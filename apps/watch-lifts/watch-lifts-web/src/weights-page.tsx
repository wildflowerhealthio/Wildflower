import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  type FinishedWorkout,
  LiftSettings,
  PhoneSettings,
  Session,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { Array, Either, ParseResult, Schema } from 'effect'
import { useState, type SubmitEvent, type JSX } from 'react'

import { FinishedWorkoutsOnPhone } from './finished-workouts-on-phone.tsx'
import { mintSessionId } from './session-id.ts'
import styles from './weights-page.module.css'

/** Why the page will not hand the weights off to a foreign `return_to`, in the user's terms. */
const FOREIGN_RETURN_TARGET_MESSAGE =
  'This page was opened with a return address that is not the Pebble app, so it will ' +
  "not send your session there. Open it again from the watchapp's settings."

/** One cell of the table: a lifter and an exercise, as indexes into the settings. */
interface Cell {
  readonly lifter: number
  readonly exercise: number
}

/** What a failed save blames: the lifters whose names, and the cells whose weights, it refused. */
interface Invalid {
  readonly lifters: ReadonlyArray<number>
  readonly cells: ReadonlyArray<Cell>
}

const NOTHING_INVALID: Invalid = { lifters: [], cells: [] }

/** A lifter as the page labels and reports them: the name typed, or the default while it is blank. */
const lifterLabel = (lifterNames: ReadonlyArray<string>, lifter: number): string => {
  const typed = (lifterNames[lifter] ?? '').trim()
  return typed === '' ? (PhoneSettings.DEFAULT.lifterNames[lifter] ?? '') : typed
}

/** A cell's lifter and exercise by name, as the page labels and reports it. */
const cellName = (lifterNames: ReadonlyArray<string>, { lifter, exercise }: Cell): string =>
  `${lifterLabel(lifterNames, lifter)}'s ${PhoneSettings.EXERCISES[exercise]?.name ?? ''}`

/** A lifter's place in the session, as the name inputs are labelled. */
const LIFTER_ORDINALS: ReadonlyArray<string> = ['First', 'Second']

/**
 * A cell's text as a number for the Schema to check: the whole number it
 * spells, or `NaN`, which the Schema refuses, when it is anything but digits.
 * `Number` alone would read `''` as 0 and `'1e2'` as 100.
 */
const parseCell = (text: string): number => {
  const trimmed = text.trim()
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
}

/** Checks the names and the table's numbers against `LiftSettings.Schema`, reporting every bad one. */
const decodeSettings = Schema.decodeUnknownEither(LiftSettings.Schema, { errors: 'all' })

const LIFTERS: ReadonlyArray<number> = Array.makeBy(PhoneSettings.LIFTER_COUNT, (lifter) => lifter)

/** Every cell of the table, in table order: exercise by exercise, each lifter's in turn. */
const ALL_CELLS: ReadonlyArray<Cell> = PhoneSettings.EXERCISES.flatMap((_, exercise) =>
  LIFTERS.map((lifter) => ({ lifter, exercise }))
)

/** What a failed decode of the settings blames, each lifter and cell once, in table order. */
const invalidOf = (error: ParseResult.ParseError): Invalid => {
  const blamed = new Set<string>()
  for (const { path } of ParseResult.ArrayFormatter.formatErrorSync(error)) {
    blamed.add(path.join('/'))
  }
  return {
    lifters: LIFTERS.filter((lifter) => blamed.has(`lifterNames/${lifter}`)),
    cells: ALL_CELLS.filter(({ lifter, exercise }) => blamed.has(`weights/${lifter}/${exercise}`)),
  }
}

/** The banner naming what stopped the save. */
const invalidMessage = (lifterNames: ReadonlyArray<string>, invalid: Invalid): string =>
  [
    ...(invalid.lifters.length > 0 ? ['Each lifter needs a name.'] : []),
    ...(invalid.cells.length > 0
      ? [
          `Each weight must be a whole number of pounds from 0 to ${PhoneSettings.MAX_WEIGHT}. ` +
            `Check ${invalid.cells.map((cell) => cellName(lifterNames, cell)).join(', ')}.`,
        ]
      : []),
  ].join(' ')

/** Props for {@link WeightsForm}. */
interface WeightsFormProps {
  /** The names and weights the form starts from. */
  readonly settings: LiftSettings.Type
  /** Where the save hands the session's settings back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The table of weights, one row per exercise and one column per lifter headed
 * by the lifter's name, and the save that hands them to the Pebble phone app
 * as a new session.
 *
 * @remarks
 * Each name and cell is free text, so a half-typed value is never rewritten
 * under the user. Save checks them all against `LiftSettings.Schema`; a bad
 * one shows a banner naming it and saves nothing.
 */
const WeightsForm = ({ settings, returnTarget, navigate }: WeightsFormProps): JSX.Element => {
  const [lifterNames, setLifterNames] = useState<ReadonlyArray<string>>(settings.lifterNames)
  const [cells, setCells] = useState<ReadonlyArray<ReadonlyArray<string>>>(() =>
    settings.weights.map((row) => row.map(String))
  )
  const [invalid, setInvalid] = useState<Invalid>(NOTHING_INVALID)

  const setCell = ({ lifter, exercise }: Cell, text: string): void => {
    setCells((current) =>
      current.map((row, l) => (l === lifter ? row.map((t, e) => (e === exercise ? text : t)) : row))
    )
  }

  const save = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const typed = {
      lifterNames: lifterNames.map((name) => name.trim()),
      weights: cells.map((row) => row.map(parseCell)),
    }
    Either.match(decodeSettings(typed), {
      onLeft: (error) => {
        setInvalid(invalidOf(error))
      },
      onRight: (decoded) => {
        setInvalid(NOTHING_INVALID)
        navigate(
          ReturnTarget.handoffUrl(
            returnTarget,
            LiftSettings.toSavedJson({ ...decoded, sessionId: mintSessionId() })
          )
        )
      },
    })
  }

  const isInvalid = (cell: Cell): boolean =>
    invalid.cells.some(
      ({ lifter, exercise }) => lifter === cell.lifter && exercise === cell.exercise
    )

  return (
    <form className={styles['form']} onSubmit={save} noValidate>
      <ErrorBanner
        error={
          invalid.lifters.length > 0 || invalid.cells.length > 0
            ? invalidMessage(lifterNames, invalid)
            : null
        }
      />
      <table className={cn(styles['table'], 'text-body-3')}>
        <thead>
          <tr>
            <th scope="col">Exercise</th>
            {LIFTERS.map((lifter) => (
              <th key={lifter} scope="col">
                <input
                  type="text"
                  autoComplete="off"
                  className={cn('input-2', styles['lifter-name'])}
                  aria-label={`${LIFTER_ORDINALS[lifter] ?? ''} lifter's name`}
                  aria-invalid={invalid.lifters.includes(lifter)}
                  value={lifterNames[lifter] ?? ''}
                  onChange={(event): void => {
                    setLifterNames((current) =>
                      current.map((name, l) => (l === lifter ? event.target.value : name))
                    )
                  }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PhoneSettings.EXERCISES.map(({ exerciseId, name }, exercise) => (
            <tr key={exerciseId}>
              <th scope="row">{name}</th>
              {LIFTERS.map((lifter) => (
                <td key={lifter}>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className={cn('input-2', styles['weight'])}
                    aria-label={`${cellName(lifterNames, { lifter, exercise })} weight, lbs`}
                    aria-invalid={isInvalid({ lifter, exercise })}
                    value={cells[lifter]?.[exercise] ?? ''}
                    onChange={(event): void => {
                      setCell({ lifter, exercise }, event.target.value)
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <button type="submit" className="button-2">
          Save to watch
        </button>
      </div>
    </form>
  )
}

/** Props for {@link WeightsPage}. */
interface WeightsPageProps {
  /** The names and weights the page was opened with, or the defaults. */
  readonly settings: LiftSettings.Type
  /** The finished workouts waiting on the phone. */
  readonly waitingWorkouts: FinishedWorkout.DecodedWaiting
  /** The Pebble phone app's `return_to`, or why the page will not hand off to it. */
  readonly returnTarget: Either.Either<ReturnTarget.Type, ReturnTarget.ForeignReturnTargetError>
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The settings page the Pebble phone app shows for WatchLifts: the two
 * lifters' names, each one's weight at every exercise, and the save that sends
 * them to the watch as today's session, under the finished workouts on the
 * phone to remove — or, when the page was opened with a `return_to` that is
 * not the Pebble app, a refusal and no save.
 */
const WeightsPage = ({
  settings,
  waitingWorkouts,
  returnTarget,
  navigate,
}: WeightsPageProps): JSX.Element => (
  <main className={styles['page']}>
    <header className={styles['header']}>
      <h1 className="text-heading-3">WatchLifts weights</h1>
      <p className={cn(styles['subtitle'], 'text-body-3')}>
        Each lifter&apos;s name and their weight at each exercise, in pounds on a{' '}
        {PhoneSettings.BAR_WEIGHT.value} lb bar. Save sends them to the watch as today&apos;s
        session. The watch has room for about {Session.LIFTER_NAME_BYTES} plain letters of a name;
        accented letters and emoji take more room, so fewer of them fit.
      </p>
    </header>

    {Either.match(returnTarget, {
      // oxlint-disable-next-line react/no-unstable-nested-components
      onLeft: () => <ErrorBanner error={FOREIGN_RETURN_TARGET_MESSAGE} />,
      // oxlint-disable-next-line react/no-unstable-nested-components
      onRight: (target) => (
        <>
          <FinishedWorkoutsOnPhone
            waiting={waitingWorkouts.waiting}
            returnTarget={target}
            navigate={navigate}
          />
          <WeightsForm settings={settings} returnTarget={target} navigate={navigate} />
        </>
      ),
    })}
  </main>
)

export { WeightsPage, type WeightsPageProps }
