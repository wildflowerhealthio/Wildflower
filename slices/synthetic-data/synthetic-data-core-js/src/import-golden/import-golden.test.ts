import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Effect, TestClock, TestContext } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AS_OF, extractorReadingPrintedText } from './generated-picks.ts'
import { GOLDEN_CASES } from './golden-cases.ts'
import { goldenTextOf, importOntoEmptyServer } from './import-onto-empty-server.ts'

/**
 * The import golden pin: every source kind `importer-core` reads, imported
 * with every suggestion taken onto an empty server, written as JSON and compared byte for byte
 * with its committed golden under `__golden__/`. A golden that changes is a
 * change to what an import writes. `vp test -u` rewrites them.
 */

/**
 * `picks` imported with every suggestion taken onto an empty server, the clock at the as-of and
 * the extractor reading the printed text.
 */
const goldenTextFor = (
  picks: Effect.Effect<readonly PickedFile.NamedBytes[], unknown>
): Promise<string> =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(AS_OF.epochMillis)
      return goldenTextOf(yield* importOntoEmptyServer(yield* picks))
    }).pipe(Effect.provide(extractorReadingPrintedText), Effect.provide(TestContext.TestContext))
  )

describe('an import with every suggestion taken onto an empty server', () => {
  // A record with no source record id is stored under a random UUID outside
  // tests. Each case mints them in order from one, so its golden is the same
  // on every run.
  beforeEach(() => {
    let minted = 0
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      minted += 1
      return `00000000-0000-4000-8000-${String(minted).padStart(12, '0')}`
    })
    return () => vi.restoreAllMocks()
  })

  it.each(GOLDEN_CASES)('writes what the $name golden pins', async ({ name, picks }) => {
    await expect(await goldenTextFor(picks)).toMatchFileSnapshot(`./__golden__/${name}.json`)
  })
})
