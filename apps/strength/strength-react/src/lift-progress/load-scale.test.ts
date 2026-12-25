import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { LiftProgress, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import { afterWorkout, startedLifterRecord } from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  gridLoadValuesOf,
  type PlacedAttempt,
  placedAttemptsOf,
  type PlotArea,
  pointLabelsOf,
} from './load-scale.ts'

describe('gridLoadValuesOf', () => {
  it('should step evenly from 0 to the first value at or above the heaviest load, in at most five steps', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (heaviest) => {
        const gridLoadValues = gridLoadValuesOf(heaviest)
        const step = gridLoadValues[1] ?? 0

        expect(gridLoadValues[0]).toBe(0)
        expect(gridLoadValues.length).toBeGreaterThanOrEqual(2)
        expect(gridLoadValues.length).toBeLessThanOrEqual(6)
        expect(Arr.lastNonEmpty(gridLoadValues)).toBeGreaterThanOrEqual(heaviest)
        expect(Arr.lastNonEmpty(gridLoadValues) - step).toBeLessThan(Math.max(heaviest, step / 2))
        gridLoadValues.forEach((loadValue, index) => {
          expect(loadValue).toBeCloseTo(index * step)
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('placedAttemptsOf', () => {
  it('should place attempts that all started at one instant in the middle, as a lone one', () => {
    expect(
      placedAttemptsOf({
        loadScale: { plotArea: PLOT_AREA, loadAtTop: 100 },
        unitRun: [squatAttemptAt(45), squatAttemptAt(45)],
      }).map(({ x }) => x)
    ).toEqual([183, 183])
  })
})

describe('pointLabelsOf', () => {
  it('should label the latest attempt alone when the first, at the same instant, would overprint it', () => {
    // Two at one load, and two so near the baseline that neither label has room below.
    const atOneLoad = placedAt(
      [45, 45],
      [
        [183, 90],
        [183, 90],
      ]
    )
    const nearTheBaseline = placedAt(
      [45, 50],
      [
        [183, 140],
        [183, 136],
      ]
    )

    expect([atOneLoad, nearTheBaseline].map(labelTextsOf)).toEqual([['45 lb'], ['50 lb']])
  })

  it('should label both attempts of one instant when their loads are far enough apart', () => {
    const placedAttempts = placedAt(
      [45, 70],
      [
        [183, 110],
        [183, 50],
      ]
    )

    expect(labelTextsOf(placedAttempts)).toEqual(['45 lb', '70 lb'])
  })

  it('should label the first, the peak and the latest attempt when the peak label has room', () => {
    const placedAttempts = placedAt(
      [45, 70, 50, 65],
      [
        [40, 120],
        [180, 60],
        [250, 90],
        [326, 80],
      ]
    )

    expect(labelTextsOf(placedAttempts)).toEqual(['45 lb', '70 lb', '65 lb'])
  })

  it('should leave the peak unlabelled when its label would overprint the latest one', () => {
    // A long history: the peak a few units left of the latest point and barely above it.
    const placedAttempts = placedAt(
      [45, 70, 50, 65],
      [
        [40, 120],
        [296, 60],
        [311, 75],
        [326, 62],
      ]
    )

    expect(labelTextsOf(placedAttempts)).toEqual(['45 lb', '65 lb'])
  })

  it('should leave the peak unlabelled when the latest attempt is as heavy', () => {
    const placedAttempts = placedAt(
      [45, 70, 50, 70],
      [
        [40, 120],
        [180, 60],
        [250, 90],
        [326, 60],
      ]
    )

    expect(labelTextsOf(placedAttempts)).toEqual(['45 lb', '70 lb'])
  })
})

// Helpers

const PLOT_AREA: PlotArea = { left: 40, right: 326, top: 24, bottom: 150 }

/** Squat attempts met at each load from 45 to 70 lb in 5 lb steps, by load. */
const squatAttemptByLoad: ReadonlyMap<number, LiftProgress.JudgedAttempt> = new Map(
  Option.getOrThrow(
    Arr.head(
      LiftProgress.forEachLift(
        Arr.makeBy(6, () => [5, 5, 5, 5, 5]).reduce(
          (record, squat) => afterWorkout({ lifterRecord: record, setRepsByExerciseId: { squat } }),
          startedLifterRecord({
            trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
            startingLoads: StrongLifts5x5.STARTING_LOADS,
          })
        )
      )
    )
  ).judgedAttempts.map((judgedAttempt) => [LiftProgress.loadValueOf(judgedAttempt), judgedAttempt])
)

/** The squat attempt at `load`, one of {@link squatAttemptByLoad}'s. */
const squatAttemptAt = (load: number): LiftProgress.JudgedAttempt =>
  Option.getOrThrow(Option.fromNullable(squatAttemptByLoad.get(load)))

/**
 * Squat attempts at `loads` (each a multiple of 5 from 45 to 70) placed at
 * `points`, in order: only their loads and positions matter to the labels.
 */
const placedAt = (
  loads: Arr.NonEmptyReadonlyArray<number>,
  points: Arr.NonEmptyReadonlyArray<readonly [number, number]>
): Arr.NonEmptyReadonlyArray<PlacedAttempt> =>
  Arr.zipWith(loads, points, (load, [x, y]) => ({
    judgedAttempt: squatAttemptAt(load),
    x,
    y,
  }))

/** The texts of the labels `pointLabelsOf` gives the placed attempts, in order. */
const labelTextsOf = (
  placedAttempts: Arr.NonEmptyReadonlyArray<PlacedAttempt>
): readonly string[] =>
  pointLabelsOf({
    plotArea: PLOT_AREA,
    markRadius: 3,
    placedAttempts,
    labelText: (judgedAttempt) => `${LiftProgress.loadValueOf(judgedAttempt)} lb`,
  }).map(({ text }) => text)
