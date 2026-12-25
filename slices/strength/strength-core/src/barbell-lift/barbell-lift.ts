import { Array as Arr, Either, Option, Record as EffectRecord } from 'effect'

import * as BarLoading from '../bar-loading/bar-loading.ts'
import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as Load from '../load/load.ts'
import type * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WarmUpSet from '../warm-up-set/warm-up-set.ts'

/** A warm-up set and how the bar is loaded for it. */
interface LoadedWarmUpSet extends WarmUpSet.Type {
  readonly barLoading: BarLoading.Type
}

/**
 * The exercise ids known to be barbell lifts, and whether each warms up from
 * the empty bar as {@link WarmUpSet.before} has it. The deadlift and the
 * barbell row do not: every rep starts from the floor, at the height plates
 * hold the bar.
 */
const WARMS_UP_FROM_EMPTY_BAR: EffectRecord.ReadonlyRecord<string, boolean> = {
  'barbell-row': false,
  'bench-press': true,
  deadlift: false,
  'overhead-press': true,
  squat: true,
}

/**
 * Whether an exercise is lifted on the common bar: it is a known barbell
 * lift, or its rule never takes the load below that bar.
 *
 * @remarks
 * Nothing on an exercise a lifter named says what it is lifted with. Its
 * rule's minimum load is the nearest thing to it: for a barbell lift that is
 * the empty bar, so one below it (`0` for a bodyweight exercise, `5` for a
 * dumbbell one) is no lift on that bar. An exercise off the bar whose rule was
 * left at the bar's weight is taken for a barbell lift.
 */
const isBarbellLift = (
  trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
): boolean => {
  const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
    trainingPlanDefinitionExercise
  )
  const commonBar =
    BarLoading.COMMON_BAR[TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule)]
  return (
    EffectRecord.has(
      WARMS_UP_FROM_EMPTY_BAR,
      TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise)
    ) ||
    TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule) >= Load.valueOf(commonBar)
  )
}

// Each `Either.getOrThrow` below unwraps a make over the common bar and plates
// of the load's own unit, which it refuses only in another unit, so it can
// only fire if those constants are broken: a defect, not an input error.

/** How the common bar is loaded to `load` with the common plates of its unit. */
const commonBarLoadingOf = (load: Load.Type): BarLoading.Type =>
  Either.getOrThrow(
    BarLoading.make({
      availablePlates: BarLoading.AvailablePlates.COMMON[Load.unitOf(load)],
      bar: BarLoading.COMMON_BAR[Load.unitOf(load)],
      load,
    })
  )

/** The smallest change the common plates of `unit` make to a load: a pair of the lightest. */
const commonLoadStepOf = (unit: Load.Unit): number =>
  2 * Math.min(...BarLoading.AvailablePlates.COMMON[unit].plates.map(({ weight }) => weight))

/**
 * How the bar is loaded for a planned exercise's load, from the common bar
 * and plates of its unit; `None` for an exercise that is not a barbell lift.
 */
const barLoadingOf = ({
  exerciseRequest,
  trainingPlanDefinitionExercise,
}: PlannedWorkout.Exercise): Option.Option<BarLoading.Type> =>
  isBarbellLift(trainingPlanDefinitionExercise)
    ? Option.some(commonBarLoadingOf(ExerciseRequest.loadOf(exerciseRequest)))
    : Option.none()

/**
 * The warm-up sets before a planned exercise's work sets, lightest first, on
 * the common bar with the common plates of its unit: {@link WarmUpSet.before}
 * in steps of their lightest pair, so the plates make every one exactly.
 *
 * @returns The sets; none when the load is near the bar, and none for an
 *   exercise not known to warm up from the empty bar, which is the
 *   deadlift, the barbell row and every one a lifter named: nothing on those
 *   says where they start from
 */
const warmUpSetsOf = ({
  exerciseRequest,
  trainingPlanDefinitionExercise,
}: PlannedWorkout.Exercise): readonly LoadedWarmUpSet[] => {
  const warmsUpFromEmptyBar = Option.contains(
    EffectRecord.get(
      WARMS_UP_FROM_EMPTY_BAR,
      TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise)
    ),
    true
  )
  if (!warmsUpFromEmptyBar) return []
  const workLoad = ExerciseRequest.loadOf(exerciseRequest)
  const unit = Load.unitOf(workLoad)
  return Arr.map(
    Either.getOrThrow(
      WarmUpSet.before({
        bar: BarLoading.COMMON_BAR[unit],
        loadStep: commonLoadStepOf(unit),
        workLoad,
      })
    ),
    (warmUpSet) => ({ ...warmUpSet, barLoading: commonBarLoadingOf(warmUpSet.load) })
  )
}

export { barLoadingOf, warmUpSetsOf }
export type { LoadedWarmUpSet }
