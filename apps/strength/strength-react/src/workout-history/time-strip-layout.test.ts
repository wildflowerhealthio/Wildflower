import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { PerformedWorkout, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import {
  afterPacedWorkout,
  type PacedSet,
  someOrFail,
  startedLifterRecord,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, Duration, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { timeStripLayoutOf } from './time-strip-layout.ts'

describe('timeStripLayoutOf', () => {
  it('should place every set within the drawing, in order, with room for its reps, whatever the spans on the record', () => {
    fc.assert(
      fc.property(pacedSetsArb, (pacedSets) => {
        const performedSets = squatSetsOf(pacedSets)

        const { width, placedSets } = timeStripLayoutOf(performedSets)

        expect(placedSets.map(({ performedSet }) => performedSet)).toEqual(performedSets)
        const centres = placedSets.map(({ centre }) => centre)
        for (const [centre, nextCentre] of Arr.zip(centres, centres.slice(1)))
          expect(nextCentre - centre).toBeGreaterThan(8.9)
        expect(centres[0]).toBeGreaterThanOrEqual(4)
        // To within what adding the same widths in another order rounds to.
        expect(centres.at(-1)).toBeLessThanOrEqual(width - 4 + 1e-9)
        expect(placedSets.map(({ block }) => Option.isSome(block))).toEqual(
          pacedSets.map(({ isTimed }) => isTimed)
        )
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('should draw twelve px a minute, a rest over six minutes as six with its length in the gap', () => {
    const { placedSets, cutRests } = timeStripLayoutOf(
      squatSetsOf([
        { reps: 5, restSeconds: 60, tookSeconds: 30, isTimed: true },
        { reps: 5, restSeconds: 180, tookSeconds: 40, isTimed: true },
        { reps: 5, restSeconds: 720, tookSeconds: 30, isTimed: true },
      ])
    )

    expect(placedSets.map(({ block }) => Option.getOrNull(block))).toEqual([
      { left: 4, width: 6 },
      { left: 46, width: 8 },
      { left: 126, width: 6 },
    ])
    expect(cutRests.map(({ rest, centre }) => [Duration.toMinutes(rest), centre])).toEqual([
      [12, 90],
    ])
  })

  it('should space untimed sets evenly between timed ones, and a step apart outside them', () => {
    const untimed = { reps: 5, restSeconds: 60, tookSeconds: 30, isTimed: false }
    const timed = { ...untimed, isTimed: true }

    // 60 + 30 + 60 + 30 + 60 seconds between the timed two: 48px, in three.
    expect(
      timeStripLayoutOf(squatSetsOf([untimed, timed, untimed, untimed, timed, untimed]))
    ).toMatchObject({
      width: 104,
      placedSets: [4, 25, 44, 60, 79, 100].map((centre) => ({ centre })),
      cutRests: [],
    })
  })
})

// Helpers

/** The squat's sets, as performed, in a workout of `pacedSets`. */
const squatSetsOf = (pacedSets: readonly PacedSet[]): readonly PerformedWorkout.PerformedSet[] => {
  const [performedWorkout] = PerformedWorkout.forEachCompleted(
    afterPacedWorkout({
      lifterRecord: startedLifterRecord({
        trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
        startingLoads: StrongLifts5x5.STARTING_LOADS,
      }),
      pacedSetsByExerciseId: { squat: pacedSets },
    })
  )
  return someOrFail(Option.fromNullable(performedWorkout?.performedLifts[0])).performedSets
}

/** Two to eight sets one after another, some overlapping the one before, any of them untimed. */
const pacedSetsArb: fc.Arbitrary<readonly PacedSet[]> = fc.array(
  fc.record({
    reps: fc.nat({ max: 12 }),
    // A set that overlaps the one before still ends after it, so the two stay in the order done.
    restSeconds: fc.integer({ min: -4, max: 1500 }),
    tookSeconds: fc.integer({ min: 5, max: 120 }),
    isTimed: fc.boolean(),
  }),
  { minLength: 2, maxLength: 8 }
)
