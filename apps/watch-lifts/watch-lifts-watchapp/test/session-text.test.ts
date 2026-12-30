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

// session-text.c words the session for the watch's screens. It needs no SDK:
// buildHostCDriver compiles it with the host C compiler under the sanitizers,
// driven through session-text-driver.c.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-session-text',
    sources: [
      join(packageDir, 'test/session-text-driver.c'),
      join(packageDir, 'src/c/session-text.c'),
    ],
  })
})

afterAll(() => {
  driver.dispose()
})

/** A load as the watch words it: no decimals it doesn't need. */
const loadText = (load: number): string => String(load)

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
