import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { wireText } from './session-arbitrary.ts'

// session-text.c words the session for the watch's screens, and session.c
// works out what goes on each end of the bar. Neither needs the SDK:
// buildHostCDriver compiles them with the host C compiler under the
// sanitizers, driven through session-text-driver.c, which takes each session
// as the wire bytes the phone sends.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-session-text',
    sources: [
      join(packageDir, 'test/session-text-driver.c'),
      join(packageDir, 'src/c/session-text.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
  })
})

afterAll(() => {
  driver.dispose()
})

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }],
  exercises: [{ exerciseId: 'squat', name: 'Squat', planned: [{ load: 60, sets: 5, reps: 5 }] }],
}

/** `SESSION` on a bar of `barWeight`, in `unit`. */
const onBar = (barWeight: number, unit: Session.LoadUnit = '[lb_av]'): Session.Type => ({
  ...SESSION,
  barWeight,
  unit,
})

/** A load as the watch words it: no decimals it doesn't need. */
const loadText = (load: number): string => String(load)

const loadArbitrary = fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2)

describe('session_text_format_load', () => {
  it.each([
    [0, '0'],
    [45, '45'],
    [102.5, '102.5'],
    [0.5, '0.5'],
    [Session.MAX_LOAD, '999.5'],
  ])('should write %f as %s', (load, text) => {
    expect(driver.run(`load ${load * 2}`)).toBe(text)
  })

  it('should write any load a Load holds whole, past the cap too', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff }), (halves) => {
        expect(driver.run(`load ${halves}`)).toBe(loadText(halves / 2))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('session_text_format_quarters', () => {
  it('should write any number of quarters exactly', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff }), (quarters) => {
        expect(driver.run(`quarters ${quarters}`)).toBe(loadText(quarters / 4))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('session_text_format_unit_and_bar', () => {
  it.each([
    ['pounds on a 45 lb bar', onBar(45), 'lb, 45 bar'],
    ['kilograms on a 20 kg bar', onBar(20, 'kg'), 'kg, 20 bar'],
    ['the heaviest bar', onBar(Session.MAX_LOAD, 'kg'), 'kg, 999.5 bar'],
  ])('should word %s', (_, session, text) => {
    expect(driver.run(`unit-and-bar ${wireText(session)}`)).toBe(text)
  })
})

describe('session_text_format_per_side', () => {
  it.each([
    ['a load over the bar', 45, 60, '7.5/side'],
    ['a half pound over a whole side', 45, 102.5, '28.75/side'],
    ['a quarter a side', 45, 45.5, '0.25/side'],
    ['the bar alone', 45, 45, '0/side'],
    ['a kilogram bar', 20, 42.5, '11.25/side'],
    ['the heaviest load', 45, Session.MAX_LOAD, '477.25/side'],
    ['the heaviest load on no bar', 0, Session.MAX_LOAD, '499.75/side'],
    ['a load just under the bar', 45, 44.5, 'less than the bar'],
    ['a load well under the bar', 45, 40, 'less than the bar'],
    ['no load at all', 45, 0, 'less than the bar'],
  ])('should word %s', (_, barWeight, load, text) => {
    expect(driver.run(`per-side ${load * 2} ${wireText(onBar(barWeight))}`)).toBe(text)
  })

  it('should never write a negative number: a side, or that the load is less than the bar', () => {
    fc.assert(
      fc.property(loadArbitrary, loadArbitrary, (barWeight, load) => {
        expect(driver.run(`per-side ${load * 2} ${wireText(onBar(barWeight))}`)).toBe(
          load < barWeight ? 'less than the bar' : `${loadText((load - barWeight) / 2)}/side`
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})
