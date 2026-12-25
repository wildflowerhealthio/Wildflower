import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import type { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { sessionArbitrary, wireText } from './session-arbitrary.ts'

// state.c holds the session the watch shows and keeps it in persist storage.
// It includes pebble.h, so buildHostCDriver builds it against the stand-in in
// pebble-stand-in/, whose persist storage state-driver.c keeps in memory for
// one scenario (one driver command line) at a time. Sessions go in and come
// out as the wire bytes the phone sends.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-state',
    sources: [
      join(packageDir, 'test/state-driver.c'),
      join(packageDir, 'src/c/state.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
    includeDirectories: [join(packageDir, 'test/pebble-stand-in')],
  })
})

afterAll(() => {
  driver.dispose()
})

/** Runs `steps` as one scenario and returns each step's output. */
const runScenario = (steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(steps.join('; ')).split('; ')

const held = (session: Session.Type): string => `held ${wireText(session)}`

/** state.c's PersistKeySession. */
const PERSIST_KEY_SESSION = 2
/** The key an earlier build kept its table of weights under, as 40 bytes. */
const PERSIST_KEY_OF_EARLIER_WEIGHTS = 1
const EARLIER_WEIGHTS_BYTES = 40

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 5, reps: 5 },
        { load: 65, sets: 5, reps: 5 },
      ],
    },
  ],
}

describe('state_load', () => {
  it('should hold no session before the phone has sent one', () => {
    expect(runScenario(['load', 'keys'])).toEqual(['none', ''])
  })

  it('should hold no session when what is persisted is not a session', () => {
    fc.assert(
      fc.property(fc.nat({ max: 256 }), (size) => {
        expect(runScenario([`persist ${PERSIST_KEY_SESSION} ${size}`, 'restart'])).toEqual([
          'persisted',
          'none',
        ])
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  // An installed watch still holds an earlier build's weights under key 1.
  it("should neither read nor touch an earlier build's weights", () => {
    const earlierWeights = Array.from({ length: EARLIER_WEIGHTS_BYTES }, () => 0x7f).join(' ')
    expect(
      runScenario([
        `persist ${PERSIST_KEY_OF_EARLIER_WEIGHTS} ${EARLIER_WEIGHTS_BYTES}`,
        'load',
        `arrive ${wireText(SESSION)}`,
        'restart',
        `persisted ${PERSIST_KEY_OF_EARLIER_WEIGHTS}`,
        'keys',
      ])
    ).toEqual([
      'persisted',
      'none',
      'taken',
      held(SESSION),
      earlierWeights,
      `${PERSIST_KEY_OF_EARLIER_WEIGHTS} ${PERSIST_KEY_SESSION}`,
    ])
  })
})

describe('state_session_arrived', () => {
  it('should take a first session and keep it across a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(runScenario(['load', `arrive ${wireText(session)}`, 'session', 'restart'])).toEqual([
          'none',
          'taken',
          held(session),
          held(session),
        ])
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should persist the session as its wire bytes, under key 2 alone', () => {
    expect(
      runScenario([
        'load',
        `arrive ${wireText(SESSION)}`,
        'keys',
        `persisted ${PERSIST_KEY_SESSION}`,
      ])
    ).toEqual(['none', 'taken', String(PERSIST_KEY_SESSION), wireText(SESSION)])
  })

  // The phone sends its session at every start of the watchapp.
  it('should change nothing when the session held arrives again, before or after a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(
          runScenario([
            `arrive ${wireText(session)}`,
            `arrive ${wireText(session)}`,
            'session',
            'restart',
            `arrive ${wireText(session)}`,
            'session',
          ])
        ).toEqual([
          'taken',
          'already-held',
          held(session),
          held(session),
          'already-held',
          held(session),
        ])
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })

  it('should know the session held by its id alone', () => {
    // Arrange: the same id over other names and loads.
    const sameId: Session.Type = { ...SESSION, lifters: [{ name: 'Zoë' }, { name: 'Ada' }] }

    // Act
    const results = runScenario([
      `arrive ${wireText(SESSION)}`,
      `arrive ${wireText(sameId)}`,
      'session',
    ])

    // Assert
    expect(results).toEqual(['taken', 'already-held', held(SESSION)])
  })

  it('should replace the session held with another, and keep that one across a restart', () => {
    fc.assert(
      fc.property(sessionArbitrary, sessionArbitrary, (first, second) => {
        fc.pre(first.id !== second.id)
        expect(
          runScenario([
            `arrive ${wireText(first)}`,
            `arrive ${wireText(second)}`,
            'session',
            'restart',
          ])
        ).toEqual(['taken', 'taken', held(second), held(second)])
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })
})
