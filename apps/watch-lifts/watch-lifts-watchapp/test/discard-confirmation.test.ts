import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

// discard-confirmation.c stands between a hold of Select and the workouts it
// would discard for a waiting session, on the new-session question and the
// finished window: the watch holds the only copy of them. It includes
// pebble.h for the timer its guard runs on, so buildHostCDriver builds it
// against the stand-in in pebble-stand-in/, whose timer
// discard-confirmation-driver.c fires when a step says a second has passed.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-discard-confirmation',
    sources: [
      join(packageDir, 'test/discard-confirmation-driver.c'),
      join(packageDir, 'src/c/windows/discard-confirmation.c'),
      join(packageDir, 'src/c/windows/appear-guard.c'),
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

describe('discard_confirmation_on_select_held', () => {
  // The offer appears unasked, and the hold may be meant for the window that was up.
  it('should ignore a hold, and a press, in the second after the offer appears', () => {
    expect(runScenario(['start', 'hold', 'press', 'hold', 'asks'])).toEqual([
      'started',
      'ignored',
      'ignored',
      'ignored',
      'no',
    ])
  })

  it('should ask before discarding, and discard only on a second hold a second after asking', () => {
    const results = runScenario([
      'start',
      'second-passes',
      'press',
      'hold',
      'asks',
      'hold',
      'press',
      'asks',
      'second-passes',
      'hold',
    ])

    expect(results).toEqual([
      'started',
      'passed',
      'counts',
      'asks',
      'yes',
      'ignored',
      'ignored',
      'yes',
      'passed',
      'discards',
    ])
  })

  it('should ask again from the start once the lifter keeps the workouts', () => {
    const results = runScenario([
      'start',
      'second-passes',
      'hold',
      'second-passes',
      'keep',
      'asks',
      'hold',
      'second-passes',
      'hold',
    ])

    expect(results.slice(4)).toEqual(['kept', 'no', 'asks', 'passed', 'discards'])
  })

  it('should start over, guarded, when the offer appears again', () => {
    const results = runScenario(['start', 'second-passes', 'hold', 'start', 'asks', 'hold'])

    expect(results.slice(3)).toEqual(['started', 'no', 'ignored'])
  })

  it('should leave no timer running once stopped, whenever that is', () => {
    expect(runScenario(['start', 'timers', 'stop', 'timers', 'stop'])).toEqual([
      'started',
      '1',
      'stopped',
      '0',
      'stopped',
    ])
    expect(
      runScenario(['start', 'second-passes', 'timers', 'hold', 'timers', 'stop', 'timers'])
    ).toEqual(['started', 'passed', '0', 'asks', '1', 'stopped', '0'])
  })

  it('should never discard on fewer than two holds, each a second after what it answers appeared', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('hold', 'press', 'second-passes', 'keep', 'start'), {
          maxLength: 30,
        }),
        (steps) => {
          // Act
          const results = runScenario(['start', ...steps])

          // Assert: a model of the same rule, kept in step with the answers.
          let guarded = true
          let asks = false
          const expected = ['started']
          for (const step of steps) {
            if (step === 'start') {
              guarded = true
              asks = false
              expected.push('started')
            } else if (step === 'second-passes') {
              guarded = false
              expected.push('passed')
            } else if (step === 'keep') {
              asks = false
              expected.push('kept')
            } else if (step === 'press') {
              expected.push(guarded ? 'ignored' : 'counts')
            } else if (guarded) {
              expected.push('ignored')
            } else if (asks) {
              expected.push('discards')
            } else {
              asks = true
              guarded = true
              expected.push('asks')
            }
          }
          expect(results).toEqual(expected)
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})
