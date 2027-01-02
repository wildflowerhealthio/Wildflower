import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildHostCDriver, type HostCDriver } from '@wildflowerhealthio/kitchen-sink/test'
import type { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'

import { sessionArbitrary, wireText } from './session-arbitrary.ts'

// What the tests of workout-log.c, log-view.c and log-layout.c share. The log
// is read from what state.c holds and a press on it is done by state.c, so
// buildHostCDriver builds them all against the stand-in in pebble-stand-in/,
// and state-driver.c presses the buttons as windows/log-window.c does, with its
// guard (windows/appear-guard.c), one scenario per command line.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

const buildLogDriver = (name: string): HostCDriver =>
  buildHostCDriver({
    name,
    sources: [
      join(packageDir, 'test/state-driver.c'),
      join(packageDir, 'src/c/state.c'),
      join(packageDir, 'src/c/rest-vibration.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/workout-log.c'),
      join(packageDir, 'src/c/log-view.c'),
      join(packageDir, 'src/c/log-layout.c'),
      join(packageDir, 'src/c/windows/appear-guard.c'),
      join(packageDir, 'src/c/heart-rate-trace.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
    includeDirectories: [join(packageDir, 'test/pebble-stand-in')],
  })

/** A press, or `wait`: a second without one, after which nothing ignores Select. */
type Button = 'select' | 'up' | 'down' | 'back' | 'hold-up' | 'hold-down' | 'wait'

/** When the first press is made, in seconds since the epoch; each after it is 10 seconds later. */
const FIRST_PRESS_AT = 1_800_000_000

const pressSteps = (
  buttons: ReadonlyArray<Button>,
  firstAt = FIRST_PRESS_AT
): ReadonlyArray<string> =>
  buttons.map((button, index) =>
    button === 'wait' ? 'pass 1000' : `press ${button} ${firstAt + 10 * index}`
  )

/** `presses` of Select, `apartMs` apart. */
const selectSteps = (
  presses: number,
  apartMs: number,
  firstAt = FIRST_PRESS_AT + 1000
): ReadonlyArray<string> =>
  Array.from({ length: presses }, (_, index) => [
    `press select ${firstAt + index}`,
    `pass ${apartMs}`,
  ]).flat()

const times = (count: number, ...buttons: ReadonlyArray<Button>): ReadonlyArray<Button> =>
  Array.from({ length: count }, () => buttons).flat()

/** The steps that send `session`, open the log and press `buttons`. */
const pressedSteps = (
  session: Session.Type,
  buttons: ReadonlyArray<Button>
): ReadonlyArray<string> => [`arrive ${wireText(session)}`, 'open', ...pressSteps(buttons)]

const twoSets: Session.PlannedExercise = { load: 60, sets: 2, reps: 5 }

/** Two sets each at Squat and Bench Press; at Deadlift the second lifter alone. */
const PAIR: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Salk' }, { name: 'Curie' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [twoSets, twoSets] },
    { exerciseId: 'bench-press', name: 'Bench Press', planned: [twoSets, twoSets] },
    { exerciseId: 'deadlift', name: 'Deadlift', planned: [null, twoSets] },
  ],
}

const NEW_SESSION: Session.Type = { ...PAIR, id: 'fedcba9876543210' }

const ALONE: Session.Type = {
  ...PAIR,
  lifters: [{ name: 'Salk' }],
  exercises: [
    { exerciseId: 'squat', name: 'Squat', planned: [twoSets] },
    { exerciseId: 'bench-press', name: 'Bench Press', planned: [twoSets] },
  ],
}

/** Start, then Down to the first lifter, who has the watch on. */
const wearerSaid: ReadonlyArray<Button> = ['select', 'down', 'select']
/** Then the first exercise, at the first lifter's warm-up. */
const arrived: ReadonlyArray<Button> = [...wearerSaid, 'select']
/** Then Down past it: the first lifter's set is on its card. */
const started: ReadonlyArray<Button> = [...arrived, 'down']
/** Select starts the set, and ends it with the reps asked for. */
const aSet: ReadonlyArray<Button> = ['select', 'select']
/** A lifter's first set at an exercise, the warm-up offered over it passed. */
const aFirstSet: ReadonlyArray<Button> = ['down', ...aSet]
/** Every set of `PAIR`, choosing each next exercise, and no warm-up. */
const everySet: ReadonlyArray<Button> = [
  ...started,
  ...aSet,
  ...aFirstSet,
  ...times(2, ...aSet),
  'select',
  ...times(2, ...aFirstSet),
  ...times(2, ...aSet),
  'select',
  ...aFirstSet,
  ...aSet,
]

const buttonsArbitrary: fc.Arbitrary<ReadonlyArray<Button>> = fc.array(
  fc.oneof(
    { weight: 10, arbitrary: fc.constant<Button>('select') },
    { weight: 3, arbitrary: fc.constantFrom<Button>('up', 'down', 'wait') },
    { weight: 1, arbitrary: fc.constantFrom<Button>('back', 'hold-up', 'hold-down') }
  ),
  { maxLength: 60 }
)

/** Any session, with any presses once its workouts are started. */
const startedAndPressedArbitrary = fc.record({
  session: sessionArbitrary,
  buttons: buttonsArbitrary.map((buttons) => [...wearerSaid, ...buttons]),
})

export {
  aFirstSet,
  ALONE,
  arrived,
  aSet,
  buildLogDriver,
  type Button,
  buttonsArbitrary,
  everySet,
  FIRST_PRESS_AT,
  NEW_SESSION,
  PAIR,
  pressedSteps,
  pressSteps,
  selectSteps,
  started,
  startedAndPressedArbitrary,
  times,
  twoSets,
  wearerSaid,
}
