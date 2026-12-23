import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Effect, FastCheck as fc, Order, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  batchArbitrary,
  fakeRegistry,
  kindOf,
  pickArbitrary,
  sameBytes,
  withIds,
} from '../../testing/claim-picks.test-helpers.ts'
import { type ClaimedPicks, claimPicks } from './claim-picks.ts'

/**
 * Covers a batch's picks claimed over a fake registry whose formats claim
 * files by name prefix: each pick claimed by one format or none, the id it
 * is stamped with, and a pick of the same bytes as an earlier one set aside.
 */

/** `picks` split by the fake registry: claimed, unrecognized, and duplicates. */
const claim = (picks: readonly PickedFile.NamedBytes[]): Promise<ClaimedPicks> =>
  Effect.runPromise(claimPicks(fakeRegistry, picks))

/**
 * Picks of which about half take the bytes of a drawn earlier pick under
 * their own name, so a batch often holds a duplicate, and often three
 * copies of one file.
 */
const picksWithDuplicatesArbitrary = (maxLength: number): fc.Arbitrary<PickedFile.NamedBytes[]> =>
  fc.array(fc.tuple(pickArbitrary, fc.option(fc.nat(), { freq: 2 })), { maxLength }).map((drawn) =>
    drawn.reduce<PickedFile.NamedBytes[]>((picks, [pick, copied]) => {
      const earlier = copied === null ? undefined : picks[copied % picks.length]
      return [...picks, earlier === undefined ? pick : { ...pick, bytes: earlier.bytes }]
    }, [])
  )

describe('claimPicks', () => {
  it('property: every pick is claimed by exactly one format (or unrecognized), pick order kept within each', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(12), async (picks) => {
        const stamped = await withIds(picks)
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const reclaimed = [...Object.values(claimed).flat(), ...unrecognized]
        expect(reclaimed.length).toBe(picks.length)
        expect(duplicates).toEqual([])
        for (const [kind, files] of Object.entries(claimed)) {
          expect(files).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === kind))
        }
        expect(unrecognized).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === undefined))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('property: the id it stamps is the slot in the whole batch, whatever format claimed it or whether it is a duplicate', async () => {
    await fc.assert(
      fc.asyncProperty(picksWithDuplicatesArbitrary(8), async (picks) => {
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const everyPick = [
          ...Object.values(claimed).flat(),
          ...unrecognized,
          ...duplicates.map(({ pickedFile }) => pickedFile),
        ]
        const ids = new Map(everyPick.map((pick) => [pick.id, pick]))
        expect(ids.size).toBe(picks.length)
        for (const [index, pick] of picks.entries()) {
          expect(ids.get(`${index}:${pick.fileName}`)?.bytes).toEqual(pick.bytes)
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('property: a pick with the bytes of an earlier pick is handed to no format, and names the first pick of those bytes', async () => {
    await fc.assert(
      fc.asyncProperty(picksWithDuplicatesArbitrary(10), async (picks) => {
        const stamped = await withIds(picks)
        const firstOfEachContent = Arr.dedupeWith(stamped, sameBytes)
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const read = [...Object.values(claimed).flat(), ...unrecognized]
        expect(
          Arr.sort(
            read.map(({ id }) => id),
            Order.string
          )
        ).toEqual(
          Arr.sort(
            firstOfEachContent.map(({ id }) => id),
            Order.string
          )
        )
        expect(duplicates).toEqual(
          stamped
            .filter((pick) => !firstOfEachContent.includes(pick))
            .map((pick) => ({
              pickedFile: pick,
              sameFileAs: firstOfEachContent.find((first) => sameBytes(first, pick)),
            }))
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read the first of two picks of one file under two names, and set the second aside', async () => {
    // Arrange
    const bytes = new TextEncoder().encode('{"log":{}}')

    const picks = [
      { fileName: 'har-report', bytes, lastModified: Option.none() },
      { fileName: 'har-report (1)', bytes, lastModified: Option.none() },
    ]
    const [first, second] = await withIds(picks)

    // Act
    const { claimed, duplicates } = await claim(picks)

    // Assert
    expect({ claimed, duplicates }).toEqual({
      claimed: { har: [first] },
      duplicates: [{ pickedFile: second, sameFileAs: first }],
    })
  })
})
